package com.movix.tv.data.account

import com.movix.tv.data.age.AgeRules
import com.movix.tv.data.movix.MovixHttpException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.put
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException
import kotlin.coroutines.resumeWithException

/** Réponse attendue sans bloquer : l'annulation coupe l'appel (déconnexion sans réseau). */
private suspend fun Call.await(): Response = suspendCancellableCoroutine { cont ->
    cont.invokeOnCancellation { cancel() }
    enqueue(object : Callback {
        override fun onFailure(call: Call, e: IOException) { if (cont.isActive) cont.resumeWithException(e) }
        override fun onResponse(call: Call, response: Response) = cont.resume(response) { _, r, _ -> r.close() }
    })
}

/** La session de la télé n'existe plus (supprimée depuis le site) : il faut se reconnecter. */
class SessionRevokedException : IOException("session révoquée")

/** Le serveur a refusé un réglage de profil (nom refusé, cinq profils déjà, profil supprimé) : réessayer tel quel ne changera rien. [wantsCode] : il demande le code parental. */
class ProfileRefusedException(val code: Int, val wantsCode: Boolean = false) : IOException("profil refusé ($code)")

/**
 * Champs d'un profil à changer sur le serveur (`PUT /api/profiles/{id}`) ;
 * `null` = inchangé, rien n'est envoyé pour ce champ. `ageRestriction` à 0
 * lève la limite (un champ absent la laisserait).
 */
data class ProfileEdit(val name: String? = null, val avatar: String? = null, val ageRestriction: Int? = null) {
    val isEmpty: Boolean get() = name == null && avatar == null && ageRestriction == null
}

@Serializable
data class LinkStart(
    val deviceCode: String,
    val userCode: String,
    val verificationUrl: String,
    val expiresIn: Int = 600,
    val interval: Int = 5,
)

/**
 * Profil du compte. `ageRestriction` : 0 ou absent = aucune restriction, sinon
 * 7, 12, 16 ou 18 (profil enfant). Lu sans faire échouer la réponse (voir
 * [AgeRestrictionSerializer]).
 */
@Serializable
data class LinkedProfile(
    val id: String,
    val name: String = "",
    val avatar: String? = null,
    @Serializable(with = AgeRestrictionSerializer::class) val ageRestriction: Int? = null,
)

/**
 * `ageRestriction` lu tel que le site le range : un nombre, parfois écrit en
 * chaîne (« 12 ») ou en décimal (12.0). Une valeur illisible ne fait pas
 * échouer toute la réponse (la liaison serait perdue) et ne vaut jamais
 * « aucune restriction » : elle prend la plus stricte du site.
 */
internal object AgeRestrictionSerializer : KSerializer<Int> {
    override val descriptor: SerialDescriptor = PrimitiveSerialDescriptor("AgeRestriction", PrimitiveKind.INT)

    override fun deserialize(decoder: Decoder): Int {
        val element = (decoder as? JsonDecoder)?.decodeJsonElement() ?: return decoder.decodeInt()
        val primitive = element as? JsonPrimitive ?: return AgeRules.UNREADABLE_LIMIT
        val number = if (primitive.isString) primitive.content.trim().toDoubleOrNull() else primitive.doubleOrNull
        return number?.takeIf { !it.isNaN() && !it.isInfinite() }?.toInt() ?: AgeRules.UNREADABLE_LIMIT
    }

    override fun serialize(encoder: Encoder, value: Int) = encoder.encodeInt(value)
}

/** [parentalCode] : le compte a un code parental. */
@Serializable
data class ProfilesResponse(val profiles: List<LinkedProfile> = emptyList(), val parentalCode: Boolean = false)

/** Réponse de `PUT /api/profiles/{id}` et de `POST /api/profiles` : `{ success, profile }`. */
@Serializable
internal data class ProfileResponse(val profile: LinkedProfile? = null)

/**
 * `expiresAt` : date ISO, ou nombre (millisecondes) sur un serveur plus ancien.
 * Un `String` strict faisait échouer toute la lecture de `/poll` pour un compte
 * VIP, et la réponse « approved » n'est remise qu'une fois : liaison perdue.
 */
@Serializable
data class LinkedVip(val active: Boolean = false, val expiresAt: JsonElement? = null, val accessKey: String? = null)

@Serializable
data class LinkPoll(
    val status: String,
    val token: String? = null,
    val userType: String? = null,
    val userId: String? = null,
    val profileId: String? = null,
    val profile: LinkedProfile? = null,
    val vip: LinkedVip? = null,
)

/**
 * Opération de `/api/sync` : `set` d'une valeur (chaîne JSON) ou `remove` ;
 * `arrayAdd`, `arrayRemove` (l'élément) et `objPatch` (le delta), en JSON dans [value].
 */
data class SyncOp(val key: String, val value: String?, val op: String = if (value == null) "remove" else "set")

/** Titre sorti d'« À voir ». */
@Serializable
data class LeftTitle(val mediaType: String = "", val tmdbId: Int = 0)

@Serializable
private data class SyncAnswer(val leftWatchlist: List<LeftTitle> = emptyList())

/**
 * Liaison de la télé au compte (code à 5 caractères) et synchronisation.
 * Contrat : `app-tv/docs/plans/2026-10-15-phase4-liaison-compte.md`.
 * Jamais d'`Origin` ni de `Referer` vers la Main API.
 */
class AccountApi(private val client: OkHttpClient, private val json: Json, private val baseUrl: HttpUrl) {
    private val jsonType = "application/json; charset=utf-8".toMediaType()

    suspend fun start(deviceName: String, clientId: String): LinkStart = post(
        "api/tv/link/start",
        buildJsonObject { put("deviceName", deviceName); put("clientId", clientId) },
        token = null,
    ) { json.decodeFromString(LinkStart.serializer(), it) }

    suspend fun poll(deviceCode: String): LinkPoll = post(
        "api/tv/link/poll",
        buildJsonObject { put("deviceCode", deviceCode) },
        token = null,
    ) { json.decodeFromString(LinkPoll.serializer(), it) }

    /**
     * Profils du compte (`GET /api/profiles`, le même appel que la page
     * « Qui regarde ? » du site) : `{ success, profiles: [{ id, name, avatar, ageRestriction, … }], parentalCode }`.
     */
    suspend fun profiles(token: String): ProfilesResponse = withContext(Dispatchers.IO) {
        val req = Request.Builder().url(url("api/profiles")).header("Authorization", "Bearer $token").build()
        client.newCall(req).await().use { res ->
            if (res.code == 401) throw SessionRevokedException()
            if (!res.isSuccessful) throw IOException("profiles ${res.code}")
            json.decodeFromString(ProfilesResponse.serializer(), res.body.string()).let { r -> r.copy(profiles = r.profiles.filter { it.id.isNotBlank() }) }
        }
    }

    /**
     * Code parental du compte : [code] à créer ou à la place de l'actuel (`PUT`),
     * [current] à retirer (`DELETE`) ou à essayer (`POST`).
     */
    suspend fun parental(method: String, token: String, current: String?, code: String? = null): ParentalLock.Outcome = withContext(Dispatchers.IO) {
        val body = buildJsonObject { code?.let { put("code", it) }; current?.let { put("parentalCode", it) } }
        val req = Request.Builder().url(url("api/profiles/parental" + if (method == "POST") "/check" else ""))
            .method(method, body.toString().toRequestBody(jsonType))
            .header("Authorization", "Bearer $token")
            .build()
        client.newCall(req).await().use { res ->
            if (res.code == 401) throw SessionRevokedException()
            if (res.isSuccessful) ParentalLock.Outcome.OK else ParentalRules.outcome(refusal(res.body.string()))
        }
    }

    /** `code` de la réponse, quand le serveur explique son refus. */
    private fun refusal(body: String): String? =
        runCatching { (json.parseToJsonElement(body) as? JsonObject)?.get("code")?.let { it as? JsonPrimitive }?.contentOrNull }.getOrNull()

    private fun refused(code: Int, body: String) =
        ProfileRefusedException(code, wantsCode = ParentalRules.outcome(refusal(body)) == ParentalLock.Outcome.WRONG)

    /**
     * Mode enfant : pose la restriction d'âge [age] (0 = aucune, 7, 12, 16 ou 18)
     * sur le profil. Seul ce champ part : le serveur ne touche qu'aux champs
     * reçus, le nom et l'avatar du profil restent ceux du site. Rend le profil
     * tel que le serveur l'a enregistré.
     */
    suspend fun updateProfileAge(token: String, profileId: String, age: Int, parentalCode: String? = null): LinkedProfile =
        updateProfile(token, profileId, ProfileEdit(ageRestriction = age), parentalCode)

    /**
     * « Gérer les profils » : envoie seulement les champs de [edit] (le serveur
     * ne modifie que ceux qu'il reçoit). Rend le profil tel que le serveur l'a
     * enregistré. [edit] vide : refusé ici, le serveur répondrait 400.
     */
    suspend fun updateProfile(token: String, profileId: String, edit: ProfileEdit, parentalCode: String? = null): LinkedProfile {
        require(!edit.isEmpty) { "rien à modifier" }
        val body = buildJsonObject {
            edit.name?.let { put("name", it) }
            edit.avatar?.let { put("avatar", it) }
            edit.ageRestriction?.let { put("ageRestriction", it) }
            parentalCode?.let { put("parentalCode", it) }
        }
        return profileCall("PUT", "api/profiles/$profileId", body, token)
    }

    /** Nouveau profil du compte (cinq au plus). [avatar] : chemin `/avatars/…` du site. */
    suspend fun createProfile(token: String, name: String, avatar: String, age: Int, parentalCode: String? = null): LinkedProfile =
        profileCall(
            "POST", "api/profiles",
            buildJsonObject { put("name", name); put("avatar", avatar); put("ageRestriction", age); parentalCode?.let { put("parentalCode", it) } },
            token,
        )

    /**
     * Supprime le profil [profileId] et, sur le serveur, son historique et ses
     * données (`DELETE /api/profiles/{id}`). Mêmes erreurs que [profileCall] ;
     * 404 (profil déjà supprimé ailleurs) : [ProfileRefusedException] de code 404.
     */
    suspend fun deleteProfile(token: String, profileId: String, parentalCode: String? = null): Unit = withContext(Dispatchers.IO) {
        val body = parentalCode?.let { buildJsonObject { put("parentalCode", it) }.toString().toRequestBody(jsonType) }
        val req = Request.Builder().url(url("api/profiles/$profileId")).delete(body)
            .header("Authorization", "Bearer $token")
            .build()
        client.newCall(req).await().use { res ->
            if (res.code == 401) throw SessionRevokedException()
            if (res.code in 400..499 && res.code != 429) throw refused(res.code, res.body.string())
            if (!res.isSuccessful) throw IOException("suppression du profil ${res.code}")
        }
    }

    /** [ProfileRefusedException] : refus du serveur (4xx) ; autre [IOException] : panne ou réponse sans profil. */
    private suspend fun profileCall(method: String, path: String, body: JsonObject, token: String): LinkedProfile = withContext(Dispatchers.IO) {
        val req = Request.Builder().url(url(path)).method(method, body.toString().toRequestBody(jsonType))
            .header("Authorization", "Bearer $token")
            .build()
        client.newCall(req).await().use { res ->
            if (res.code == 401) throw SessionRevokedException()
            // 429 : trop d'appels, réessayer plus tard peut marcher (ce n'est pas un refus).
            if (res.code in 400..499 && res.code != 429) throw refused(res.code, res.body.string())
            if (!res.isSuccessful) throw IOException("$path ${res.code}")
            json.decodeFromString(ProfileResponse.serializer(), res.body.string()).profile?.takeIf { it.id.isNotBlank() }
                ?: throw IOException("$path : réponse sans profil")
        }
    }

    /** Données du profil (clés du site → valeurs en chaîne). */
    suspend fun profileData(token: String, profileId: String): Map<String, String> = withContext(Dispatchers.IO) {
        val req = Request.Builder().url(url("api/profiles/$profileId/data")).header("Authorization", "Bearer $token").build()
        client.newCall(req).await().use { res ->
            if (res.code == 401) throw SessionRevokedException()
            if (!res.isSuccessful) throw MovixHttpException(res.code, "profile data ${res.code}")
            val root = json.parseToJsonElement(res.body.string()) as? JsonObject
            // Une réponse sans données n'est pas un profil vide : la télé effacerait sa bibliothèque.
            val data = root?.get("data") as? JsonObject ?: throw IOException("profile data sans données")
            data.mapNotNull { (k, v) -> v.asStoredString()?.let { k to it } }.toMap()
        }
    }

    /** @return titres que le serveur a retirés d'« À voir » : commencés ou vus. */
    suspend fun sync(token: String, userType: String, userId: String, profileId: String, ops: List<SyncOp>): List<LeftTitle> {
        if (ops.isEmpty()) return emptyList()
        val body = buildJsonObject {
            put("userType", userType)
            put("userId", userId)
            put("profileId", profileId)
            put("ops", buildJsonArray {
                ops.forEach { op ->
                    add(buildJsonObject {
                        put("op", op.op)
                        put("key", op.key)
                        when (op.op) {
                            "set" -> put("value", op.value)
                            "arrayAdd", "arrayRemove" -> put("value", json.parseToJsonElement(op.value!!))
                            "objPatch" -> put("delta", json.parseToJsonElement(op.value!!))
                        }
                    })
                }
            })
        }
        // L'envoi est fait : une réponse illisible ne doit pas le refaire.
        return post("api/sync", body, token) { raw -> runCatching { json.decodeFromString(SyncAnswer.serializer(), raw).leftWatchlist }.getOrDefault(emptyList()) }
    }

    /** Supprime la session de la télé côté serveur (« Se déconnecter »). */
    suspend fun deleteSession(token: String, sessionId: String) {
        runCatching { post("api/sessions/delete", buildJsonObject { put("sessionId", sessionId) }, token) { } }
    }

    private suspend fun <T> post(path: String, body: JsonObject, token: String?, parse: (String) -> T): T = withContext(Dispatchers.IO) {
        val req = Request.Builder().url(url(path)).post(body.toString().toRequestBody(jsonType))
            .apply { if (token != null) header("Authorization", "Bearer $token") }
            .build()
        client.newCall(req).await().use { res ->
            if (res.code == 401 && token != null) throw SessionRevokedException()
            if (!res.isSuccessful) throw MovixHttpException(res.code, "$path ${res.code}")
            parse(res.body.string())
        }
    }

    private fun url(path: String): HttpUrl = baseUrl.newBuilder().addPathSegments(path.trimStart('/')).build()

    /** Le site range des chaînes ; on accepte aussi un objet ou un tableau (rendu en JSON). */
    private fun JsonElement.asStoredString(): String? = when (this) {
        is JsonPrimitive -> if (isString) content else contentOrNull
        is JsonObject, is JsonArray -> toString()
    }
}
