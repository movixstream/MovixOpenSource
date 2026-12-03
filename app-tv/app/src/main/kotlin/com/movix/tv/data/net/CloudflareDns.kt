package com.movix.tv.data.net

import android.util.Log
import okhttp3.Dns
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.dnsoverhttps.DnsOverHttps
import java.net.Inet4Address
import java.net.InetAddress
import java.net.UnknownHostException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * Toutes les résolutions de l'appli passent par le DNS de Cloudflare, en
 * DNS chiffré (DoH) : les FAI bloquent des domaines Movix et des CDN de
 * lecture par leur DNS, et le DNS en clair se lit ou se détourne.
 *
 * - Adresses de Cloudflare écrites en dur : aucune résolution du système
 *   pour joindre le résolveur.
 * - Réseau qui coupe 1.1.1.1 (pare-feu d'entreprise, portail captif) : DNS
 *   du système, et Cloudflare mis de côté 60 s pour ne pas payer son délai
 *   à chaque connexion.
 * - Nom que Cloudflare ne connaît pas (nom de la box, réseau local) : DNS
 *   du système pour ce nom.
 * - IPv4 d'abord, comme avant : voir [ipv4First].
 */
object CloudflareDns : Dns {
    private const val TAG = "MovixDns"
    private const val PAUSE_MS = 60_000L
    /** Réponses gardées 2 min : chaque segment de curl et chaque nouvelle connexion redemandent l'adresse. */
    private const val CACHE_MS = 120_000L

    @Volatile
    private var pausedUntil = 0L

    private class Cached(val addresses: List<InetAddress>, val expires: Long)
    private val cache = ConcurrentHashMap<String, Cached>()

    private val doh: DnsOverHttps by lazy {
        val bootstrap = OkHttpClient.Builder()
            .connectTimeout(3, TimeUnit.SECONDS)
            .callTimeout(5, TimeUnit.SECONDS)
            .build()
        DnsOverHttps.Builder()
            .client(bootstrap)
            .url("https://cloudflare-dns.com/dns-query".toHttpUrl())
            .bootstrapDnsHosts(
                listOf("1.1.1.1", "1.0.0.1", "2606:4700:4700::1111", "2606:4700:4700::1001")
                    .map { InetAddress.getByName(it) },
            )
            .includeIPv6(true)
            // Sans ça, chaque nom est d'abord classé « local » ou « public »
            // d'après la liste des suffixes publics, lue dans les ressources
            // d'OkHttp ; un nom local échoue de toute façon chez Cloudflare,
            // puis passe par le système (voir resolve).
            .resolvePrivateAddresses(true)
            .build()
    }

    override fun lookup(hostname: String): List<InetAddress> = ipv4First(resolve(hostname))

    private fun resolve(hostname: String): List<InetAddress> {
        // Adresse IP écrite telle quelle, ou nom local (localhost, .local) :
        // rien à demander à Cloudflare.
        if (isLiteral(hostname) || hostname.equals("localhost", true) || hostname.endsWith(".local", true)) {
            return Dns.SYSTEM.lookup(hostname)
        }
        val now = System.currentTimeMillis()
        cache[hostname]?.let { if (now < it.expires) return it.addresses }
        if (now >= pausedUntil) {
            try {
                return doh.lookup(hostname).also {
                    if (cache.size > 512) cache.clear()
                    cache[hostname] = Cached(it, now + CACHE_MS)
                }
            } catch (e: Exception) {
                // UnknownHostException sans cause : Cloudflare a répondu (nom
                // inconnu, nom de réseau local) ; le système est essayé pour ce
                // nom seulement. Sinon Cloudflare n'a pas pu être joint.
                if (e !is UnknownHostException || e.cause != null) {
                    pausedUntil = System.currentTimeMillis() + PAUSE_MS
                    Log.w(TAG, "Cloudflare injoignable, DNS du système pendant 60 s : ${e.cause ?: e}")
                }
            }
        }
        return Dns.SYSTEM.lookup(hostname)
    }

    /** Vrai pendant les 60 s de DNS du système après un échec de Cloudflare. */
    internal fun paused(): Boolean = System.currentTimeMillis() < pausedUntil

    private fun isLiteral(host: String): Boolean =
        host.contains(':') || host.all { it.isDigit() || it == '.' }

    /**
     * IPv4 seulement quand l'hôte en a une ; l'IPv6 ne sert que pour un hôte
     * sans IPv4.
     *
     * Trier ne suffit pas : OkHttp remet l'IPv6 en tête (« happy eyeballs ») et
     * ne fait la course que sur la connexion TCP. Sur un réseau où l'IPv6
     * accepte la connexion mais n'achemine rien (émulateur, box mal réglée),
     * la poignée de main TLS attendait tout le délai de lecture, 20 s, avant
     * le repli IPv4. Les jetons de lecture Vodix sont aussi liés à l'IP qui
     * les a demandés : tout le lecteur sort donc par la même famille d'IP.
     */
    fun ipv4First(all: List<InetAddress>): List<InetAddress> =
        all.filterIsInstance<Inet4Address>().ifEmpty { all }
}
