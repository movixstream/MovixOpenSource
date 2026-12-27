#include "MovixQuickJS.h"
#include "quickjs.h"

#include <pthread.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

/// Pile laissée au C au-delà de la limite du script (conversions, fonctions natives).
static const size_t stack_margin = 512 * 1024;
static const size_t default_stack = 512 * 1024;

struct MQJSSandbox {
    JSRuntime *runtime;
    JSContext *context;
    size_t stack_limit;
    /// Fin de l'exécution en cours (`CLOCK_UPTIME_RAW`) ; 0 : aucune.
    uint64_t deadline;
};

static uint64_t now(void) { return clock_gettime_nsec_np(CLOCK_UPTIME_RAW); }

/// Appelée régulièrement par QuickJS : vrai arrête le script, sans `catch` possible.
static int interrupted(JSContext *context, void *opaque) {
    (void)context;
    const MQJSSandbox *sandbox = opaque;
    return sandbox->deadline != 0 && now() >= sandbox->deadline;
}

MQJSSandbox *mqjs_create(size_t memory_limit, size_t stack_limit) {
    MQJSSandbox *sandbox = calloc(1, sizeof(*sandbox));
    if (!sandbox) return NULL;
    sandbox->stack_limit = stack_limit ? stack_limit : default_stack;
    sandbox->runtime = JS_NewRuntime();
    if (!sandbox->runtime) {
        free(sandbox);
        return NULL;
    }
    JS_SetMemoryLimit(sandbox->runtime, memory_limit);
    JS_SetMaxStackSize(sandbox->runtime, sandbox->stack_limit);
    JS_SetInterruptHandler(sandbox->runtime, interrupted, sandbox);
    sandbox->context = JS_NewContext(sandbox->runtime);
    if (!sandbox->context) {
        JS_FreeRuntime(sandbox->runtime);
        free(sandbox);
        return NULL;
    }
    return sandbox;
}

void mqjs_destroy(MQJSSandbox *sandbox) {
    if (!sandbox) return;
    JS_FreeContext(sandbox->context);
    JS_FreeRuntime(sandbox->runtime);
    free(sandbox);
}

/// Copie en C du texte d'une valeur ; « error » si la conversion échoue (mémoire, `toString` piégé).
static char *text_of(JSContext *context, JSValueConst value) {
    size_t length = 0;
    const char *text = JS_ToCStringLen(context, &length, value);
    if (!text) {
        JS_FreeValue(context, JS_GetException(context));
        return strdup("error");
    }
    char *copy = malloc(length + 1);
    if (copy) {
        memcpy(copy, text, length);
        copy[length] = 0;
    }
    JS_FreeCString(context, text);
    return copy;
}

typedef struct {
    MQJSSandbox *sandbox;
    const char *code;
    size_t length;
    const char *filename;
    double timeout_ms;
    char *text;
    bool ok;
} Run;

static void *run_script(void *opaque) {
    Run *run = opaque;
    MQJSSandbox *sandbox = run->sandbox;
    JSContext *context = sandbox->context;
    // Nouveau fil : QuickJS mesure la pile depuis ici.
    JS_UpdateStackTop(sandbox->runtime);
    sandbox->deadline = now() + (uint64_t)(run->timeout_ms * 1e6);

    JSValue value = JS_Eval(context, run->code, run->length, run->filename, JS_EVAL_TYPE_GLOBAL);
    run->ok = !JS_IsException(value);
    if (run->ok) {
        // Promesses en attente, comme à la fin d'un script dans un navigateur.
        JSContext *job = NULL;
        while (now() < sandbox->deadline && JS_IsJobPending(sandbox->runtime)
               && JS_ExecutePendingJob(sandbox->runtime, &job) >= 0) {}
        if (!JS_IsUndefined(value) && !JS_IsNull(value)) run->text = text_of(context, value);
    } else {
        JSValue error = JS_GetException(context);
        run->text = text_of(context, error);
        JS_FreeValue(context, error);
    }
    JS_FreeValue(context, value);
    sandbox->deadline = 0;
    return NULL;
}

bool mqjs_eval(MQJSSandbox *sandbox, const char *code, size_t length, const char *filename,
               double timeout_ms, char **out) {
    *out = NULL;
    Run run = {
        .sandbox = sandbox, .code = code, .length = length, .filename = filename, .timeout_ms = timeout_ms,
    };
    // Les fils des files du système n'ont que 512 Ko de pile, moins que ce qu'un script peut demander.
    pthread_attr_t attributes;
    if (pthread_attr_init(&attributes) != 0) return false;
    pthread_attr_set_qos_class_np(&attributes, QOS_CLASS_USER_INITIATED, 0);
    const size_t page = 16 * 1024;
    const size_t stack = (sandbox->stack_limit + stack_margin + page - 1) / page * page;
    pthread_t thread;
    const bool started = pthread_attr_setstacksize(&attributes, stack) == 0
        && pthread_create(&thread, &attributes, run_script, &run) == 0;
    pthread_attr_destroy(&attributes);
    if (!started) return false;
    // Attente bornée : QuickJS interrompt le script à l'échéance.
    pthread_join(thread, NULL);
    *out = run.text;
    return run.ok;
}

void mqjs_free(char *text) { free(text); }
