import Foundation
import JavaScriptCore

/// Octets entre Swift et JavaScriptCore : `Uint8Array` (ou toute vue typée,
/// ou `ArrayBuffer`) dans un sens, `Uint8Array` neuf dans l'autre.
nonisolated enum JSBytes {
    /// Contenu d'une vue typée ou d'un `ArrayBuffer` ; `nil` pour tout autre valeur.
    static func data(_ value: JSValue?) -> Data? {
        guard let value, let context = value.context, value.isObject else { return nil }
        let ctx = context.jsGlobalContextRef
        let ref = value.jsValueRef
        let type = JSValueGetTypedArrayType(ctx, ref, nil)
        guard type != kJSTypedArrayTypeNone, let object = JSValueToObject(ctx, ref, nil) else { return nil }
        if type == kJSTypedArrayTypeArrayBuffer {
            let length = JSObjectGetArrayBufferByteLength(ctx, object, nil)
            guard length > 0, let base = JSObjectGetArrayBufferBytesPtr(ctx, object, nil) else { return Data() }
            return Data(bytes: base, count: length)
        }
        let length = JSObjectGetTypedArrayByteLength(ctx, object, nil)
        guard length > 0 else { return Data() }
        // Le pointeur rendu est celui du début du tampon : la vue commence à `offset`.
        let offset = JSObjectGetTypedArrayByteOffset(ctx, object, nil)
        guard let base = JSObjectGetTypedArrayBytesPtr(ctx, object, nil) else { return Data() }
        return Data(bytes: base.advanced(by: offset), count: length)
    }

    /// `Uint8Array` neuf, copie de `data`.
    static func array(_ data: Data, in context: JSContext) -> JSValue {
        let ctx = context.jsGlobalContextRef
        guard let object = JSObjectMakeTypedArray(ctx, kJSTypedArrayTypeUint8Array, data.count, nil) else {
            return JSValue(nullIn: context)
        }
        if !data.isEmpty, let base = JSObjectGetTypedArrayBytesPtr(ctx, object, nil) {
            let offset = JSObjectGetTypedArrayByteOffset(ctx, object, nil)
            data.withUnsafeBytes { raw in
                base.advanced(by: offset).copyMemory(from: raw.baseAddress!, byteCount: data.count)
            }
        }
        return JSValue(jsValueRef: object, in: context)
    }
}
