import CommonCrypto
import CryptoKit
import Foundation

/// Chiffrement et empreintes pour `crypto.subtle` du polyfill : ce que
/// demandent les extracteurs (SHA, AES-CBC, AES-CTR, AES-GCM).
nonisolated enum ExtractCrypto {
    static func digest(_ algorithm: String, _ data: Data) -> Data {
        switch algorithm.uppercased() {
        case "SHA-1": Data(Insecure.SHA1.hash(data: data))
        case "SHA-384": Data(SHA384.hash(data: data))
        case "SHA-512": Data(SHA512.hash(data: data))
        default: Data(SHA256.hash(data: data))
        }
    }

    /// `nil` si l'opération échoue (clé, tag ou remplissage invalides).
    static func aes(encrypt: Bool, name: String, key: Data, iv: Data, data: Data, tagBits: Int, aad: Data) -> Data? {
        switch name.uppercased() {
        case "AES-GCM": gcm(encrypt: encrypt, key: key, iv: iv, data: data, tagBits: tagBits, aad: aad)
        case "AES-CTR": cryptor(encrypt: encrypt, mode: CCMode(kCCModeCTR), padding: CCPadding(ccNoPadding), key: key, iv: iv, data: data)
        default: cryptor(encrypt: encrypt, mode: CCMode(kCCModeCBC), padding: CCPadding(ccPKCS7Padding), key: key, iv: iv, data: data)
        }
    }

    private static func gcm(encrypt: Bool, key: Data, iv: Data, data: Data, tagBits: Int, aad: Data) -> Data? {
        // CryptoKit ne connaît que le tag de 128 bits, celui que tout le monde utilise.
        guard tagBits == 128, let nonce = try? AES.GCM.Nonce(data: iv) else { return nil }
        let symmetric = SymmetricKey(data: key)
        if encrypt {
            guard let box = try? AES.GCM.seal(data, using: symmetric, nonce: nonce, authenticating: aad) else { return nil }
            return box.ciphertext + box.tag
        }
        guard data.count >= 16,
              let box = try? AES.GCM.SealedBox(nonce: nonce, ciphertext: data.dropLast(16), tag: data.suffix(16)) else { return nil }
        return try? AES.GCM.open(box, using: symmetric, authenticating: aad)
    }

    private static func cryptor(encrypt: Bool, mode: CCMode, padding: CCPadding, key: Data, iv: Data, data: Data) -> Data? {
        guard [16, 24, 32].contains(key.count) else { return nil }
        // CBC déchiffre des blocs entiers : sinon Java (Android) refuse, CommonCrypto rendrait n'importe quoi.
        if mode == CCMode(kCCModeCBC), !encrypt, data.isEmpty || data.count % kCCBlockSizeAES128 != 0 { return nil }
        let ivBytes = iv.count == kCCBlockSizeAES128 ? iv : Data(count: kCCBlockSizeAES128)
        var ref: CCCryptorRef?
        let status = key.withUnsafeBytes { keyPtr in
            ivBytes.withUnsafeBytes { ivPtr in
                CCCryptorCreateWithMode(
                    CCOperation(encrypt ? kCCEncrypt : kCCDecrypt), mode, CCAlgorithm(kCCAlgorithmAES), padding,
                    ivPtr.baseAddress, keyPtr.baseAddress, key.count, nil, 0, 0,
                    mode == CCMode(kCCModeCTR) ? CCModeOptions(kCCModeOptionCTR_BE) : 0, &ref)
            }
        }
        guard status == kCCSuccess, let ref else { return nil }
        defer { CCCryptorRelease(ref) }
        var out = Data(count: CCCryptorGetOutputLength(ref, data.count, true))
        guard !out.isEmpty else { return Data() }
        var moved = 0
        var finalMoved = 0
        let ok = out.withUnsafeMutableBytes { outPtr -> Bool in
            let update = data.withUnsafeBytes { inPtr in
                CCCryptorUpdate(ref, inPtr.baseAddress, data.count, outPtr.baseAddress, outPtr.count, &moved)
            }
            guard update == kCCSuccess else { return false }
            let final = CCCryptorFinal(ref, outPtr.baseAddress!.advanced(by: moved), outPtr.count - moved, &finalMoved)
            return final == kCCSuccess
        }
        guard ok else { return nil }
        return out.prefix(moved + finalMoved)
    }
}
