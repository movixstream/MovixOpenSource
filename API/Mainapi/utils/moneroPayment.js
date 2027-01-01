'use strict';
const crypto = require('crypto');
const axios = require('axios');
const VIP_PACKS = Object.freeze({ 5:{amountEur:5,vipMonths:12}, 7:{amountEur:7,vipMonths:18}, 10:{amountEur:10,vipMonths:24}, 15:{amountEur:15,vipMonths:36}, 20:{amountEur:20,vipMonths:48} });
const provider = () => String(process.env.MONERO_PROVIDER||'rpc').toLowerCase();
function config(){return {enabled: provider()==='rpc' ? Boolean(process.env.MONERO_WALLET_RPC_URL) : Boolean(process.env.MONERO_GATEWAY_URL&&process.env.MONERO_WEBHOOK_SECRET),provider:provider(),confirmationsRequired:Math.max(1,Number(process.env.MONERO_MIN_CONFIRMATIONS)||10),plans:Object.values(VIP_PACKS).map(p=>({priceEur:p.amountEur,months:p.vipMonths}))};}
async function rpc(method, params = {}) {
  const url = process.env.MONERO_WALLET_RPC_URL;
  if (!url) throw Error('MONERO_WALLET_RPC_URL non configuré');
  const body = { jsonrpc: '2.0', id: '0', method, params };
  const username = process.env.MONERO_WALLET_RPC_USER || '';
  const password = process.env.MONERO_WALLET_RPC_PASS || '';
  const request = (headers = {}) => axios.post(url, body, { headers, timeout: 15000, validateStatus: () => true });
  let response = await request();
  if (response.status === 401 && (username || password)) {
    const challenge = response.headers?.['www-authenticate'] || '';
    if (!/^Digest\s/i.test(challenge)) throw Error('Authentification Digest Monero RPC requise');
    const fields = Object.fromEntries([...challenge.matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]+))/g)].map((match) => [match[1], match[2] || match[3]]));
    const nonce = fields.nonce; const realm = fields.realm; const qop = (fields.qop || '').split(',').map((value) => value.trim());
    if (!nonce || !realm || (qop.length && !qop.includes('auth'))) throw Error('Challenge Digest Monero RPC invalide');
    const hash = (value) => crypto.createHash('md5').update(value).digest('hex');
    const parsed = new URL(url); const uri = `${parsed.pathname}${parsed.search}` || '/';
    const nc = '00000001'; const cnonce = crypto.randomBytes(12).toString('hex');
    const ha1 = hash(`${username}:${realm}:${password}`); const ha2 = hash(`POST:${uri}`);
    const digest = qop.length ? hash(`${ha1}:${nonce}:${nc}:${cnonce}:auth:${ha2}`) : hash(`${ha1}:${nonce}:${ha2}`);
    const authHeader = `Digest username="${username}", realm="${realm}", nonce="${nonce}", uri="${uri}", response="${digest}"${fields.opaque ? `, opaque="${fields.opaque}"` : ''}${qop.length ? `, qop=auth, nc=${nc}, cnonce="${cnonce}"` : ''}`;
    response = await request({ Authorization: authHeader });
  }
  if (response.status < 200 || response.status >= 300) throw Error(`Monero RPC HTTP ${response.status}`);
  if (response.data?.error) throw Error(response.data.error.message || 'Monero RPC error');
  return response.data?.result || {};
}

async function createInvoice(pool, payload, auth){const eur=Number(payload.amountEur);const plan=VIP_PACKS[eur];if(!plan)throw Object.assign(Error('Plan VIP invalide'),{statusCode:400});const id=crypto.randomUUID();const expires=new Date(Date.now()+60*60*1000);const amountXmr=Number((eur/Number(process.env.MONERO_EUR_PER_XMR||150)).toFixed(12));if(!(amountXmr>0))throw Error('Prix XMR invalide');let address='',gatewayId=null,subaddressIndex=null,payAmount=null;if(provider()==='rpc'){const r=await rpc('create_address',{account_index:Number(process.env.MONERO_ACCOUNT_INDEX||0),label:`vip-${id}`});address=r.address;subaddressIndex=Number(r.address_index);}else if(provider()==='nowpayments'){const r=await axios.post(`${String(process.env.MONERO_GATEWAY_URL).replace(/\/$/,'')}/payment`,{price_amount:eur,price_currency:'eur',pay_currency:'xmr',order_id:id,ipn_callback_url:payload.webhookUrl,order_description:`VIP Movix ${plan.vipMonths} mois`},{headers:{'x-api-key':process.env.MONERO_GATEWAY_API_KEY},timeout:15000});address=r.data.pay_address;gatewayId=String(r.data.payment_id||'');payAmount=r.data.pay_amount == null ? null : String(r.data.pay_amount);}else throw Error('MONERO_PROVIDER doit être rpc ou nowpayments');if(!address)throw Error('Adresse XMR indisponible');await pool.execute(`INSERT INTO vip_monero_orders (order_id,user_id,user_type,session_id,plan_eur,vip_months,address,amount_xmr,pay_amount,provider_payment_id,subaddress_index,status,confirmations,required_confirmations,expires_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,'pending',0,?,?)`,[id,String(auth.userId),auth.userType,auth.sessionId||null,eur,plan.vipMonths,address,amountXmr,payAmount,gatewayId,subaddressIndex,config().confirmationsRequired,expires]);return {orderId:id,address,amountXmr,...(payAmount ? { payAmount } : {}),moneroUri:`monero:${address}?tx_amount=${amountXmr}`,expiresAt:expires.toISOString(),confirmationsRequired:config().confirmationsRequired};}
function sortJson(value) {
  if (Array.isArray(value)) return value.map(sortJson);
  if (value && typeof value === 'object') {
    return Object.keys(value).sort().reduce((result, key) => { result[key] = sortJson(value[key]); return result; }, {});
  }
  return value;
}
function safeEqualHex(a, b) {
  const left = String(a || ''); const right = String(b || '');
  if (!/^[a-f\d]+$/i.test(left) || left.length !== right.length || left.length % 2) return false;
  return crypto.timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'));
}
function verifyWebhook(rawBody, signature) {
  const secret = process.env.MONERO_WEBHOOK_SECRET;
  if (!secret || !rawBody || !signature) return false;
  let payload;
  try { payload = JSON.parse(Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody)); }
  catch { return false; }
  const expected = crypto.createHmac('sha512', secret).update(JSON.stringify(sortJson(payload))).digest('hex');
  return safeEqualHex(signature, expected);
}
async function readRpcTransfers(order) {
  const result = await rpc('get_transfers', { in: true, pool: true, account_index: Number(process.env.MONERO_ACCOUNT_INDEX || 0), filter_by_subaddress: true, subaddr_indices: [Number(order.subaddress_index || 0)] });
  const transfers = [...(result.in || []), ...(result.pool || [])];
  const incoming = transfers.filter((transfer) => Number(transfer.amount || 0) > 0);
  return incoming.reduce((total, transfer) => ({
    amount: total.amount + Number(transfer.amount || 0),
    confirmations: Math.max(total.confirmations, Number(transfer.confirmations || 0)),
    txid: transfer.txid || total.txid,
  }), { amount: 0, confirmations: 0, txid: null });
}

module.exports={VIP_PACKS,config,rpc,createInvoice,verifyWebhook,readRpcTransfers,provider};
