// Bac à sable QuickJS vu de Swift : le strict nécessaire de `quickjs.h`,
// dont les macros et valeurs ne passent pas en Swift.
#ifndef MOVIX_QUICKJS_H
#define MOVIX_QUICKJS_H

#include <stdbool.h>
#include <stddef.h>

#pragma clang assume_nonnull begin

/// Un moteur et un contexte neufs, sans accès aux fichiers ni au réseau.
/// Un seul appel à la fois, de n'importe quel fil.
typedef struct MQJSSandbox MQJSSandbox;

/// `memory_limit` et `stack_limit` en octets (pile à 0 : 512 Ko). `NULL` si la mémoire manque.
MQJSSandbox *_Nullable mqjs_create(size_t memory_limit, size_t stack_limit);
void mqjs_destroy(MQJSSandbox *_Nullable sandbox);

/// Exécute `code` (UTF-8, `length` octets) pendant `timeout_ms` au plus : au-delà,
/// QuickJS l'interrompt, même dans une boucle sans fin. Vrai si le script a réussi ;
/// `out` reçoit alors la valeur en texte (`NULL` pour `undefined` et `null`),
/// sinon le message d'erreur s'il y en a un. À libérer avec `mqjs_free`.
bool mqjs_eval(MQJSSandbox *sandbox, const char *code, size_t length, const char *filename,
               double timeout_ms, char *_Nullable *_Nonnull out);
void mqjs_free(char *_Nullable text);

#pragma clang assume_nonnull end

#endif
