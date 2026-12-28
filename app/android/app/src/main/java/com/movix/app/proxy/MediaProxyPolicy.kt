package com.movix.app.proxy

import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.util.Arrays
import java.util.Locale
import okio.ByteString.Companion.decodeBase64

internal enum class MediaProxyMode {
    LOOPBACK,
    CAST_LAN,
}

internal data class MediaProxySessionAccess(
    val mode: MediaProxyMode,
    val bindAddress: InetAddress,
    val allowedClientAddress: InetAddress?,
) {
    init {
        when (mode) {
            MediaProxyMode.LOOPBACK -> {
                require(bindAddress.isLoopbackAddress) {
                    "Loopback sessions must bind loopback"
                }
                require(allowedClientAddress == null) {
                    "Loopback sessions cannot carry Cast access"
                }
            }

            MediaProxyMode.CAST_LAN -> {
                MediaProxyPolicy.requireUsableCastLanAddress(bindAddress)
                MediaProxyPolicy.requireUsableCastLanAddress(
                    requireNotNull(allowedClientAddress) {
                        "Cast receiver address required"
                    },
                )
            }
        }
    }

    override fun toString(): String = "MediaProxySessionAccess(mode=$mode, redacted=true)"

    companion object {
        fun loopback(): MediaProxySessionAccess = MediaProxySessionAccess(
            mode = MediaProxyMode.LOOPBACK,
            bindAddress = InetAddress.getLoopbackAddress(),
            allowedClientAddress = null,
        )

        fun castLan(
            bindAddress: InetAddress,
            allowedClientAddress: InetAddress,
        ): MediaProxySessionAccess = MediaProxySessionAccess(
            mode = MediaProxyMode.CAST_LAN,
            bindAddress = MediaProxyPolicy.requireUsableCastLanAddress(bindAddress),
            allowedClientAddress =
                MediaProxyPolicy.requireUsableCastLanAddress(allowedClientAddress),
        )
    }
}

object MediaProxyPolicy {
    private const val MAX_URL_LENGTH = 16_384
    private const val MAX_HEADER_VALUE_LENGTH = 8_192
    // « Mozilla/5.0 Chrome/140.0.0.0 » est un User-Agent qu'aucun navigateur
    // n'emet : envoye a cote d'un Sec-Ch-Ua qui annonce Chrome 140, il signait
    // nos requetes aussi surement qu'une absence d'entete. On emet donc la
    // chaine complete, alignee sur PLAYBACK_SEC_CH_UA et sur le relais Python
    // (API/proxiesembed/server.py, FSVID_VIDZY_CLIENT_HINTS).
    // Chrome 142 et non 140 : depuis le 2026-10-26, Fsvid/Vidzy servent un faux
    // master qui boucle sur lui-même à la chaîne exacte « Windows Chrome 140 ».
    private const val PLAYBACK_USER_AGENT =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
            "(KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36"

    // Fsvid/Vidzy exigent un Referer sur un de leurs domaines ET la presence de
    // Sec-Ch-Ua. Sans cet en-tete leur CDN repond 302 vers .../troll/master.m3u8
    // (fsvid) ou 403 (vidzy). La valeur exacte est ignoree, seule la presence
    // compte, donc on aligne celle d'un Chrome recent.
    const val PLAYBACK_SEC_CH_UA =
        "\"Chromium\";v=\"142\", \"Not=A?Brand\";v=\"24\", \"Google Chrome\";v=\"142\""

    // Un vrai Chrome ne dissocie jamais les trois indices client. Poser
    // Sec-Ch-Ua seul revenait a annoncer un navigateur tout en le contredisant
    // sur la meme requete.
    const val PLAYBACK_SEC_CH_UA_MOBILE = "?0"
    const val PLAYBACK_SEC_CH_UA_PLATFORM = "\"Windows\""
    // Uqload : q=0 demande identity et conserve les octets des playlists et
    // des Range : OkHttp ne decompresse plus automatiquement gzip quand
    // Accept-Encoding est fourni par l'appelant.
    private const val PROVIDER_MEDIA_ACCEPT_ENCODING =
        "identity, gzip;q=0, deflate;q=0, br;q=0, zstd;q=0"
    // Fsvid/Vidzy servent un faux master (sa variante renvoie le master
    // lui-même) à tout Accept-Encoding autre que celui de Chrome, `identity`
    // compris (mesuré le 2026-10-26). Le CDN répond alors en gzip pour les
    // playlists : les chemins OkHttp le décodent (decodedManualResponse),
    // Cronet le fait seul.
    private const val FSVID_VIDZY_MEDIA_ACCEPT_ENCODING = "gzip, deflate, br, zstd"
    private val providerDecoySegmentPattern = Regex("^/e/seg\\d+\\.ts$")
    private val uqloadHostPattern = Regex("(?:^|\\.)uqload\\.[a-z]{2,24}$")
    private val tokenPattern = Regex("^[A-Za-z0-9_-]{8,128}$")
    private val numericIpv4Pattern = Regex("^\\d{1,3}(?:\\.\\d{1,3}){3}$")
    private val uriAttributePattern = Regex("""URI=(["'])(.*?)\1""", RegexOption.IGNORE_CASE)
    private val subtitleMediaPattern = Regex(
        """(?:^|[:,])\s*TYPE\s*=\s*SUBTITLES(?:\s*,|$)""",
        RegexOption.IGNORE_CASE,
    )
    private val allowedRequestHeaders = mapOf(
        "accept" to "Accept",
        "accept-language" to "Accept-Language",
        "content-type" to "Content-Type",
        "if-modified-since" to "If-Modified-Since",
        "if-none-match" to "If-None-Match",
        "origin" to "Origin",
        "range" to "Range",
        "referer" to "Referer",
        // Fsvid/Vidzy renvoient leur flux leurre (302 vers .../troll/master.m3u8)
        // ou une 403 si Sec-Ch-Ua manque : cet en-tete doit atteindre l'amont.
        // Ses deux jumeaux aussi : un vrai Chrome ne les dissocie jamais, et les
        // filtrer ici revenait a signer nos requetes comme non-navigateur alors
        // meme que le pont JS prenait soin de les poser.
        "sec-ch-ua" to "Sec-Ch-Ua",
        "sec-ch-ua-mobile" to "Sec-Ch-Ua-Mobile",
        "sec-ch-ua-platform" to "Sec-Ch-Ua-Platform",
        "sec-fetch-dest" to "Sec-Fetch-Dest",
        "sec-fetch-mode" to "Sec-Fetch-Mode",
        "sec-fetch-site" to "Sec-Fetch-Site",
        "user-agent" to "User-Agent",
    )
    // Ces en-têtes-là décrivent la requête du lecteur — la plage d'octets qu'il
    // veut, ce qu'il a déjà en cache — donc ils doivent l'emporter sur ceux du
    // pont. Pas `accept-language` ni `accept` : ceux-là décrivent l'IDENTITÉ du
    // client, que le pont épingle pour rejouer celle qui a obtenu le jeton.
    // Mesuré sur un 403 LuluStream : le pont émettait
    // « fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7 » et la requête locale du lecteur
    // l'écrasait par la liste de locales de l'appareil (« …,ka-GE;q=0.8,… »),
    // faisant présenter au CDN un client autre que celui qu'il avait signé.
    private val allowedLocalOverrideHeaders = setOf(
        "if-modified-since",
        "if-none-match",
        "range",
    )

    // Parite iOS (MediaProxyPolicy.swift/isReservedLocalHost) : un upstream ne
    // doit jamais viser un nom reserve au reseau local. Bloquer uniquement
    // "localhost" laissait passer les noms mDNS/.internal qui resolvent vers le
    // LAN de l'utilisateur une fois le DNS interroge.
    private val reservedLocalHostSuffixes = listOf(
        "localhost",
        "local",
        "home.arpa",
        "internal",
        "localdomain",
    )

    @Suppress("UNUSED_PARAMETER")
    fun playbackUserAgent(rawUrl: String): String = PLAYBACK_USER_AGENT

    fun playbackAcceptEncoding(rawUrl: String): String? {
        val host = runCatching { URI(rawUrl).host?.lowercase(Locale.US)?.trimEnd('.') }
            .getOrNull() ?: return null
        if (PROVIDER_DECOY_HOST_SUFFIXES.any { host == it || host.endsWith(".$it") }) {
            return FSVID_VIDZY_MEDIA_ACCEPT_ENCODING
        }
        return if (uqloadHostPattern.containsMatchIn(host)) PROVIDER_MEDIA_ACCEPT_ENCODING else null
    }

    /**
     * Vrai si l'upstream doit passer par OkHttp plutôt que par Cronet. Seul
     * Uqload : son profil exige un Accept-Encoding que Cronet réécrit.
     */
    fun requiresOkHttpUpstream(rawUrl: String): Boolean {
        val host = runCatching { URI(rawUrl).host?.lowercase(Locale.US)?.trimEnd('.') }
            .getOrNull() ?: return false
        return uqloadHostPattern.containsMatchIn(host)
    }

    /**
     * Vrai si l'upstream doit imiter un vrai Chrome (libcurl-impersonate, voir
     * [ImpersonateMediaProxyUpstream]) : Fsvid/Vidzy.
     *
     * Leur CDN a d'abord trié sur l'empreinte TLS (2026-10-17, OkHttp refusé,
     * Cronet accepté), puis sur l'Accept-Encoding exact de Chrome (2026-10-26,
     * Cronet refusé car il réécrit cet en-tête, OkHttp accepté). Depuis le
     * 2026-10-30, il exige les deux : un ClientHello qui propose
     * X25519MLKEM768 et « gzip, deflate, br, zstd ». Aucune des deux piles
     * Android ne les réunit ; seul un profil de navigateur complet le fait.
     */
    fun requiresBrowserImpersonation(rawUrl: String): Boolean {
        val host = runCatching { URI(rawUrl).host?.lowercase(Locale.US)?.trimEnd('.') }
            .getOrNull() ?: return false
        return PROVIDER_DECOY_HOST_SUFFIXES.any { host == it || host.endsWith(".$it") }
    }

    fun validatePublicHttpsUrl(
        rawUrl: String,
        resolver: (String) -> List<InetAddress> = {
            InetAddress.getAllByName(it).toList()
        },
    ): URI {
        val uri = validateHttpsUrlSyntax(rawUrl)
        val host = requireNotNull(uri.host).lowercase(Locale.US)
        val addresses = runCatching { resolver(host) }
            .getOrElse { throw IllegalArgumentException("Upstream DNS failed") }
        require(addresses.isNotEmpty()) { "Upstream DNS returned no address" }
        require(addresses.none(::isForbiddenAddress)) {
            "Private upstream is forbidden"
        }
        return uri
    }

    fun validateHttpsUrlSyntax(rawUrl: String): URI {
        require(rawUrl.length in 1..MAX_URL_LENGTH) { "Invalid upstream URL" }
        val uri = runCatching { URI(rawUrl) }
            .getOrElse { throw IllegalArgumentException("Invalid upstream URL") }
        require(uri.scheme?.lowercase(Locale.US) == "https") {
            "HTTPS upstream required"
        }
        require(uri.userInfo == null) { "Upstream credentials are forbidden" }
        require(uri.port == -1 || uri.port == 443) { "Unsupported upstream port" }

        val host = uri.host?.trim()?.lowercase(Locale.US)
        require(!host.isNullOrEmpty()) { "Missing upstream host" }
        require(!isReservedLocalHost(host)) {
            "Loopback upstream is forbidden"
        }

        if (numericIpv4Pattern.matches(host) || host.contains(':')) {
            val literal = runCatching { InetAddress.getByName(host) }
                .getOrElse { throw IllegalArgumentException("Invalid upstream address") }
            require(!isForbiddenAddress(literal)) { "Private upstream is forbidden" }
        }
        return uri
    }

    fun isReservedLocalHost(host: String): Boolean {
        val unqualified = host.trimEnd('.').lowercase(Locale.US)
        if (unqualified.isEmpty()) return false
        return reservedLocalHostSuffixes.any {
            unqualified == it || unqualified.endsWith(".$it")
        }
    }

    fun isForbiddenAddress(address: InetAddress): Boolean {
        if (
            address.isAnyLocalAddress ||
            address.isLoopbackAddress ||
            address.isLinkLocalAddress ||
            address.isSiteLocalAddress ||
            address.isMulticastAddress
        ) {
            return true
        }

        val bytes = address.address
        if (address is Inet4Address && bytes.size == 4) {
            val first = bytes[0].toInt() and 0xff
            val second = bytes[1].toInt() and 0xff
            val third = bytes[2].toInt() and 0xff
            if (first == 0 || first >= 224) return true
            if (first == 100 && second in 64..127) return true
            if (first == 192 && second == 0 && third == 0) return true
            if (first == 192 && second == 0 && third == 2) return true
            if (first == 192 && second == 88 && third == 99) return true
            if (first == 198 && second in 18..19) return true
            if (first == 198 && second == 51 && third == 100) return true
            if (first == 203 && second == 0 && third == 113) return true
        }
        if (address is Inet6Address && bytes.isNotEmpty()) {
            val first = bytes[0].toInt() and 0xff
            if (first and 0xfe == 0xfc) return true
            if (
                bytes.size == 16 &&
                (bytes[0].toInt() and 0xff) == 0x20 &&
                (bytes[1].toInt() and 0xff) == 0x01 &&
                (bytes[2].toInt() and 0xff) == 0x0d &&
                (bytes[3].toInt() and 0xff) == 0xb8
            ) {
                return true
            }
        }
        return false
    }

    /**
     * Vrai si l'URL est le flux leurre servi par Fsvid/Vidzy quand ils jugent la
     * requete illegitime. Leur CDN repond alors 302 vers .../troll/master.m3u8,
     * ou sert en 200 une playlist de segments `/e/segN.ts` : les relayer ferait
     * lire la video troll au lieu d'echouer.
     */
    fun isProviderDecoyUrl(rawUrl: String): Boolean {
        val uri = runCatching { URI(rawUrl) }.getOrNull() ?: return false
        val host = uri.host?.lowercase(Locale.US)?.trimEnd('.') ?: return false
        val providerHost = PROVIDER_DECOY_HOST_SUFFIXES.any {
            host == it || host.endsWith(".$it")
        }
        if (!providerHost) return false
        val path = uri.path?.lowercase(Locale.US) ?: return false
        return path.split('/').any { it == "troll" } ||
            providerDecoySegmentPattern.matches(path)
    }

    private val PROVIDER_DECOY_HOST_SUFFIXES =
        listOf("fsvid.lol", "vidzy.cc", "vidzy.org")

    fun sanitizeRequestHeaders(input: Map<String, String>): Map<String, String> {
        val output = linkedMapOf<String, String>()
        for ((rawName, rawValue) in input) {
            val canonicalName = allowedRequestHeaders[rawName.trim().lowercase(Locale.US)]
                ?: continue
            val value = rawValue.trim()
            if (
                value.isEmpty() ||
                value.length > MAX_HEADER_VALUE_LENGTH ||
                value.contains('\r') ||
                value.contains('\n')
            ) {
                continue
            }
            output[canonicalName] = value
        }
        return output
    }

    fun sanitizeLocalRequestHeaders(input: Map<String, String>): Map<String, String> {
        return sanitizeRequestHeaders(
            input.filterKeys {
                it.trim().lowercase(Locale.US) in allowedLocalOverrideHeaders
            },
        )
    }

    private val fctvHostPattern = Regex("^[a-z0-9-]+(?:\\.[a-z0-9-]+)+$", RegexOption.IGNORE_CASE)
    private val fctvPathPattern = Regex("^/[^/\\s]\\S*$")

    // Paramètre masqué : <8 caractères aléatoires> + rot13(base64(texte)).
    private fun decodeFctvSegmentParam(rawValue: String): String? = runCatching {
        // URLDecoder rendrait un « + » de base64 sous forme d'espace.
        URLDecoder.decode(rawValue.replace("+", "%2B"), StandardCharsets.UTF_8.name())
            .drop(8)
            .map { char ->
                when (char) {
                    in 'a'..'z' -> 'a' + (char - 'a' + 13) % 26
                    in 'A'..'Z' -> 'A' + (char - 'A' + 13) % 26
                    else -> char
                }
            }
            .joinToString("")
            .decodeBase64()
            ?.utf8()
    }.getOrNull()

    /**
     * L'adresse visible d'un segment FCTV mène à un hôte de secours qui répond
     * 484. La vraie est cachée dans ses paramètres : `_ctump` porte l'hôte,
     * `_ctuph` le chemin signé. Même décodage que `src/utils/fctvPlaylistLoader.ts`,
     * qui ne voit pas ces adresses ici : le relais les a déjà remplacées.
     */
    fun directFctvSegmentUrl(url: String): String? {
        val params = url.substringAfter('?', "").split('&').associate {
            it.substringBefore('=') to it.substringAfter('=', "")
        }
        val host = decodeFctvSegmentParam(params["_ctump"] ?: return null)?.substringAfterLast('@')
        val pathAndQuery = decodeFctvSegmentParam(params["_ctuph"] ?: return null)
        if (host == null || !fctvHostPattern.matches(host)) return null
        if (pathAndQuery == null || !fctvPathPattern.matches(pathAndQuery)) return null
        return "https://$host$pathAndQuery"
    }

    private val vidzyHostPattern = Regex("(?:^|\\.)vidzy\\.(?:org|cc)$", RegexOption.IGNORE_CASE)

    // Paramètres d'un média `/hls/…` de Vidzy (vides s'il n'en a pas), sinon null.
    private fun vidzyHlsParams(rawUrl: String): List<String>? {
        val uri = runCatching { URI(rawUrl) }.getOrNull() ?: return null
        val host = uri.host ?: return null
        if (!uri.scheme.equals("https", ignoreCase = true) || !vidzyHostPattern.containsMatchIn(host)) return null
        if (uri.rawPath?.startsWith("/hls/") != true) return null
        return uri.rawQuery.orEmpty().split('&').filter(String::isNotEmpty)
    }

    /**
     * Adresse d'une playlist, résolue contre [playlistUrl]. Depuis le
     * 2026-12-28, le master Vidzy porte son jeton (`?s=…&e=…`) mais ses
     * playlists donnent des adresses qui ne l'ont pas, refusées en 403 : on le
     * recopie, comme leur lecteur. Même règle dans server.py
     * (`sign_vidzy_hls_url`) et `src/utils/vidzyHls.ts`.
     */
    fun resolvePlaylistUrl(playlistUrl: String, reference: String): String {
        val url = URI(playlistUrl).resolve(reference).toString()
        val playlistParams = vidzyHlsParams(playlistUrl) ?: return url
        val signature = playlistParams.firstOrNull { it.startsWith("s=") } ?: return url
        val expires = playlistParams.firstOrNull { it.startsWith("e=") } ?: return url
        val params = vidzyHlsParams(url) ?: return url
        if (params.any { it.startsWith("s=") }) return url
        return "$url${if (params.isEmpty()) "?" else "&"}$signature&$expires"
    }

    fun rewritePlaylist(
        playlist: String,
        baseUrl: String,
        wrapDirectSubtitles: Boolean = true,
        localize: (String) -> String,
    ): String {
        runCatching { URI(baseUrl) }
            .getOrElse { throw IllegalArgumentException("Invalid playlist base URL") }

        fun resolve(rawValue: String): String? {
            val value = rawValue.trim()
            if (
                value.isEmpty() ||
                value.startsWith("data:", ignoreCase = true) ||
                value.startsWith("blob:", ignoreCase = true)
            ) {
                return null
            }
            return runCatching { resolvePlaylistUrl(baseUrl, value) }.getOrNull()
        }

        fun rewrite(rawValue: String): String {
            val absolute = resolve(rawValue) ?: return rawValue
            return localize(directFctvSegmentUrl(absolute) ?: absolute)
        }

        fun wrapDirectSubtitle(rawValue: String): String? {
            val absolute = resolve(rawValue) ?: return null
            val path = runCatching {
                URI(absolute).path.lowercase(Locale.US)
            }.getOrDefault("")
            if (!path.endsWith(".vtt") && !path.endsWith(".srt")) return null

            val wrapper = buildString {
                append("#EXTM3U\n")
                append("#EXT-X-VERSION:3\n")
                append("#EXT-X-TARGETDURATION:999999\n")
                append("#EXT-X-MEDIA-SEQUENCE:0\n")
                append("#EXTINF:999999.0,\n")
                append(localize(absolute))
                append("\n#EXT-X-ENDLIST\n")
            }
            val encoded = URLEncoder.encode(
                wrapper,
                StandardCharsets.UTF_8.name(),
            ).replace("+", "%20")
            return "data:application/vnd.apple.mpegurl,$encoded"
        }

        return playlist.lineSequence().joinToString("\n") { line ->
            if (line.isBlank()) {
                line
            } else if (!line.trimStart().startsWith("#")) {
                val leading = line.takeWhile(Char::isWhitespace)
                val trailing = line.takeLastWhile(Char::isWhitespace)
                leading + rewrite(line.trim()) + trailing
            } else {
                val directSubtitle =
                    line.trimStart().startsWith("#EXT-X-MEDIA:", ignoreCase = true) &&
                        subtitleMediaPattern.containsMatchIn(line)
                uriAttributePattern.replace(line) { match ->
                    val quote = match.groupValues[1]
                    val value = match.groupValues[2]
                    val rewritten = if (directSubtitle && wrapDirectSubtitles) {
                        wrapDirectSubtitle(value) ?: rewrite(value)
                    } else {
                        rewrite(value)
                    }
                    "URI=$quote$rewritten$quote"
                }
            }
        }
    }

    fun buildLoopbackUrl(
        port: Int,
        processSecret: String,
        sessionId: String,
        resourceId: String,
    ): String {
        require(port in 1..65_535) { "Invalid loopback port" }
        require(tokenPattern.matches(processSecret)) { "Invalid process secret" }
        require(tokenPattern.matches(sessionId)) { "Invalid session id" }
        require(tokenPattern.matches(resourceId)) { "Invalid resource id" }
        return "http://127.0.0.1:$port/p/$processSecret/$sessionId/$resourceId"
    }

    fun buildCastUrl(
        bindAddress: InetAddress,
        port: Int,
        sessionId: String,
        resourceId: String,
    ): String {
        require(port in 1..65_535) { "Invalid Cast proxy port" }
        require(tokenPattern.matches(sessionId)) { "Invalid session id" }
        require(tokenPattern.matches(resourceId)) { "Invalid resource id" }
        val address = requireUsableCastLanAddress(bindAddress)
        val literal = address.hostAddress
            ?.substringBefore('%')
            ?.takeIf(String::isNotBlank)
            ?: throw IllegalArgumentException("Invalid Cast LAN address")
        val authority = if (address is Inet6Address) "[$literal]" else literal
        return "http://$authority:$port/cast/$sessionId/$resourceId"
    }

    fun requireUsableCastLanAddress(address: InetAddress): InetAddress {
        require(
            !address.isAnyLocalAddress &&
                !address.isLoopbackAddress &&
                !address.isLinkLocalAddress &&
                !address.isMulticastAddress,
        ) {
            "Unsafe Cast LAN address"
        }
        if (address is Inet4Address) {
            val first = address.address[0].toInt() and 0xff
            require(first != 0 && first < 224) { "Unsafe Cast LAN address" }
        }
        return address
    }

    fun validateReceiverOrigin(rawOrigin: String): String {
        val uri = runCatching { URI(rawOrigin) }
            .getOrElse { throw IllegalArgumentException("Invalid receiver origin") }
        require(uri.scheme?.lowercase(Locale.US) == "https") {
            "HTTPS receiver origin required"
        }
        require(!uri.host.isNullOrBlank() && uri.userInfo == null) {
            "Invalid receiver origin"
        }
        require(uri.path.isNullOrEmpty() && uri.query == null && uri.fragment == null) {
            "Receiver origin cannot contain a path, query, or fragment"
        }
        require(uri.port == -1 || uri.port in 1..65_535) {
            "Invalid receiver origin port"
        }
        return URI(
            "https",
            null,
            uri.host.lowercase(Locale.US),
            uri.port,
            null,
            null,
            null,
        ).toString()
    }

    fun sameSocketPeer(expected: InetAddress, actual: InetAddress): Boolean {
        if (!Arrays.equals(expected.address, actual.address)) return false
        if (expected is Inet6Address && actual is Inet6Address) {
            val expectedScope = expected.scopeId
            val actualScope = actual.scopeId
            return expectedScope == actualScope || expectedScope == 0 || actualScope == 0
        }
        return expected::class == actual::class
    }

    fun isOpaqueToken(value: String): Boolean = tokenPattern.matches(value)
}
