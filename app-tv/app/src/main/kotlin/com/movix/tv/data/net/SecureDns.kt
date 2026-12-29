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
 * Toutes les résolutions de l'appli passent en DNS chiffré (DoH) : les FAI
 * bloquent des domaines Movix et des CDN de lecture par leur DNS, et le DNS en
 * clair se lit ou se détourne.
 *
 * 1. Cloudflare.
 * 2. FDN (fdn.fr), si Cloudflare est injoignable ou refuse le nom : certains
 *    pays, comme la Belgique, lui font bloquer des sites.
 * 3. DNS du système : réseau qui coupe les deux (portail captif, pare-feu), ou
 *    nom qu'ils ne connaissent pas (box, réseau local).
 *
 * Adresses des résolveurs écrites en dur : aucune résolution du système pour
 * les joindre. IPv4 d'abord : voir [ipv4First].
 */
object SecureDns : Dns {
    private val chain = DnsChain(
        listOf(
            listOf(resolver("Cloudflare", "cloudflare-dns.com", "1.1.1.1", "1.0.0.1", "2606:4700:4700::1111", "2606:4700:4700::1001")),
            // Chaque serveur de FDN a son propre certificat : deux adresses, pas une.
            listOf(
                resolver("FDN ns0", "ns0.fdn.fr", "80.67.169.12", "2001:910:800::12"),
                resolver("FDN ns1", "ns1.fdn.fr", "80.67.169.40", "2001:910:800::40"),
            ),
        ),
    )

    override fun lookup(hostname: String): List<InetAddress> = ipv4First(chain.lookup(hostname))

    /** Résolveurs mis de côté après un échec, dans l'ordre d'essai. */
    internal fun paused(): List<String> = chain.paused()

    internal fun resolvers(): List<DnsChain.Resolver> = chain.resolvers()

    private fun resolver(name: String, host: String, vararg addresses: String) = DnsChain.Resolver(name) {
        DnsOverHttps.Builder()
            .client(
                OkHttpClient.Builder()
                    .connectTimeout(3, TimeUnit.SECONDS)
                    .callTimeout(5, TimeUnit.SECONDS)
                    .build(),
            )
            .url("https://$host/dns-query".toHttpUrl())
            .bootstrapDnsHosts(addresses.map { InetAddress.getByName(it) })
            .includeIPv6(true)
            // Sans ça, chaque nom est d'abord classé « local » ou « public »
            // d'après la liste des suffixes publics, lue dans les ressources
            // d'OkHttp ; un nom local échoue de toute façon chez eux, puis
            // passe par le système.
            .resolvePrivateAddresses(true)
            .build()
    }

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

/**
 * Résolveurs essayés dans l'ordre, puis [system]. Dans un groupe, le suivant ne
 * sert que si le précédent est injoignable ; un nom refusé passe au groupe
 * d'après.
 */
internal class DnsChain(
    private val groups: List<List<Resolver>>,
    private val system: Dns = Dns.SYSTEM,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    class Resolver(val name: String, build: () -> Dns) {
        val dns: Dns by lazy(build)
        @Volatile var pausedUntil = 0L
    }

    private class Cached(val addresses: List<InetAddress>, val expires: Long)
    private val cache = ConcurrentHashMap<String, Cached>()

    fun lookup(hostname: String): List<InetAddress> {
        if (isLocal(hostname)) return system.lookup(hostname)
        cache[hostname]?.let { if (clock() < it.expires) return it.addresses }
        for (group in groups) {
            for (resolver in group) {
                if (clock() < resolver.pausedUntil) continue
                try {
                    // Un blocage peut répondre par une fausse adresse (0.0.0.0) au lieu d'un refus.
                    val found = resolver.dns.lookup(hostname).filterNot { it.isAnyLocalAddress || it.isLoopbackAddress }
                    if (found.isEmpty()) break
                    if (cache.size > 512) cache.clear()
                    cache[hostname] = Cached(found, clock() + CACHE_MS)
                    return found
                } catch (e: Exception) {
                    // UnknownHostException sans cause : le résolveur a répondu, il
                    // ne connaît pas ce nom ou le refuse. Sinon il est injoignable.
                    if (e is UnknownHostException && e.cause == null) break
                    resolver.pausedUntil = clock() + PAUSE_MS
                    Log.w(TAG, "${resolver.name} injoignable, mis de côté 60 s : ${e.cause ?: e}")
                }
            }
        }
        return system.lookup(hostname)
    }

    fun resolvers(): List<Resolver> = groups.flatten()

    fun paused(): List<String> = resolvers().filter { clock() < it.pausedUntil }.map { it.name }

    /** Adresse IP écrite telle quelle, ou nom local : rien à demander dehors. */
    private fun isLocal(host: String): Boolean =
        host.contains(':') || host.all { it.isDigit() || it == '.' } ||
            host.equals("localhost", true) || host.endsWith(".local", true)

    private companion object {
        const val TAG = "MovixDns"
        /** Pour ne pas payer le délai d'un résolveur coupé à chaque connexion. */
        const val PAUSE_MS = 60_000L
        /** Réponses gardées 2 min : chaque segment de curl et chaque nouvelle connexion redemandent l'adresse. */
        const val CACHE_MS = 120_000L
    }
}
