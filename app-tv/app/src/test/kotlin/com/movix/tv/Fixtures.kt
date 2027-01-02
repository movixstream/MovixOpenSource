package com.movix.tv

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File

/** Cas communs à toutes les plateformes (`tests/fixtures/<name>.json`) : une liste de cas par règle. */
class Fixtures(name: String) {
    private val root = Json.parseToJsonElement(File("../../tests/fixtures/$name.json").readText()).jsonObject

    /** Joue chaque cas de [rule] ; le message d'un échec commence par le nom du cas. */
    fun each(rule: String, check: (JsonObject) -> Unit) = root.getValue(rule).jsonArray.map { it.jsonObject }.forEach { case ->
        try { check(case) } catch (e: Throwable) { throw AssertionError("${case.str("name")} : ${e.message}", e) }
    }
}

fun JsonObject.str(name: String): String? = this[name]?.takeIf { it !is JsonNull }?.jsonPrimitive?.content
/** Valeur gardée par la télé : le JSON en texte. */
fun JsonObject.raw(name: String): String? = this[name]?.takeIf { it !is JsonNull }?.toString()
fun JsonObject.list(name: String): JsonArray = getValue(name).jsonArray
