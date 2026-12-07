"""Verify the Apple provisioning profile and the actual signatures on the produced app."""
import hashlib
import math
import plistlib
import struct
import subprocess
import tempfile
import zipfile
from datetime import datetime
from pathlib import Path
from cryptography import x509
from cryptography.hazmat.primitives import serialization
from cryptography.x509.oid import NameOID

APP = "Payload/Movix.app/"
TEAM = "VCLF9HXC5M"
BUNDLE = "com.movix.app." + TEAM
APP_ID = TEAM + "." + BUNDLE
DNS = "com.apple.developer.networking.networkextension"
DOMAINS = "com.apple.developer.associated-domains"
REQUIRED = {DNS: ["dns-settings"], DOMAINS: ["applinks:movix.tax"]}
CLAIMS = {**REQUIRED, "application-identifier": APP_ID, "com.apple.developer.team-identifier": TEAM,
          "get-task-allow": False, "keychain-access-groups": [APP_ID]}

def check(ok, message):
    if not ok:
        raise ValueError(message)

def sha(data):
    return hashlib.sha256(data).hexdigest()

def verified_profile(secrets):
    with tempfile.TemporaryDirectory() as temp:
        signer = Path(temp) / "signer.pem"
        root = secrets / "apple-root.pem"
        anchor = x509.load_pem_x509_certificate(root.read_bytes())
        check(sha(anchor.public_bytes(serialization.Encoding.DER)) == "b0b1730ecbc7ff4505142c49f1295e6eda6bcaed7e2c68c5be91b5a11001f024", "Apple root mismatch")
        profile = (secrets / "profile.mobileprovision").read_bytes()
        reply = subprocess.run(["openssl", "cms", "-verify", "-binary", "-inform", "DER", "-purpose", "any",
                                "-CAfile", str(root), "-no-CApath", "-no-CAstore", "-signer", str(signer)],
                               input=profile, capture_output=True, check=True)
        cn = x509.load_pem_x509_certificate(signer.read_bytes()).subject.get_attributes_for_oid(NameOID.COMMON_NAME)[0].value
        check(cn == "Apple iPhone OS Provisioning Profile Signing", "unexpected profile signer")
    info = plistlib.loads(reply.stdout)
    cert = (secrets / "distribution.cer").read_bytes()
    leaf = x509.load_der_x509_certificate(cert)
    check(leaf.subject.get_attributes_for_oid(NameOID.ORGANIZATIONAL_UNIT_NAME)[0].value == TEAM, "wrong Apple team")
    now = datetime.utcnow()
    check(info["CreationDate"] <= now < info["ExpirationDate"] and leaf.not_valid_before <= now < leaf.not_valid_after, "expired or inactive signing identity")
    check(info["TeamIdentifier"] == [TEAM] and info["ApplicationIdentifierPrefix"] == [TEAM] and cert in info["DeveloperCertificates"], "profile signing identity mismatch")
    allow = info["Entitlements"]
    check("iOS" in info["Platform"] and info.get("ProvisionedDevices") and not info.get("ProvisionsAllDevices") and not info.get("LocalProvision"), "expected Ad Hoc profile")
    check(all(allow.get(k) == CLAIMS[k] for k in ("application-identifier", "com.apple.developer.team-identifier", "get-task-allow")), "profile application ID or distribution rights mismatch")
    check("dns-settings" in allow.get(DNS, []), "DNS Settings not allowed")
    domains = allow.get(DOMAINS, [])
    check(domains == "*" or isinstance(domains, list) and ("*" in domains or "applinks:movix.tax" in domains), "Associated Domains not allowed")
    check(any(group in allow.get("keychain-access-groups", []) for group in (TEAM + ".*", APP_ID)), "keychain group not allowed")
    return profile, cert

def tlv(tag, data):
    n = len(data)
    encoded = n.to_bytes(max(1, (n.bit_length() + 7) // 8), "big")
    length = bytes([n]) if n < 128 else bytes([128 + len(encoded)]) + encoded
    return bytes([tag]) + length + data

def der_value(value):
    if isinstance(value, str):
        return tlv(12, value.encode())
    if isinstance(value, bool):
        return tlv(1, b"\xff" if value else b"\0")
    if isinstance(value, list):
        return tlv(48, b"".join(map(der_value, value)))
    if isinstance(value, dict):
        return tlv(176, b"".join(tlv(48, der_value(k) + der_value(value[k])) for k in sorted(value)))
    raise TypeError("unknown entitlement value")

def verify_binary(z, prefix, executable, identity, claims, temp):
    binary = z.read(prefix + executable)
    check(z.getinfo(prefix + executable).external_attr >> 16 & 0o111, "missing executable permission")
    check(binary[:4] == bytes.fromhex("cffaedfe"), "unsupported Mach-O format")
    offset = None
    pos = 32
    for _ in range(struct.unpack_from("<I", binary, 16)[0]):
        command, size = struct.unpack_from("<II", binary, pos)
        check(size >= 8 and pos + size <= len(binary), "bad Mach-O load command")
        if command == 29:
            offset, total = struct.unpack_from("<II", binary, pos + 8)
        pos += size
    check(offset is not None, "missing Mach-O signature")
    signature = binary[offset:offset + total]
    magic, length, count = struct.unpack_from(">3I", signature)
    check(magic == 0xfade0cc0 and length <= len(signature), "bad signature container")
    slots = {}
    for i in range(count):
        slot, start = struct.unpack_from(">II", signature, 12 + i * 8)
        size = struct.unpack_from(">I", signature, start + 4)[0]
        check(start + size <= length and slot not in slots, "bad signature slot")
        slots[slot] = signature[start:start + size]
    cd = slots[0]
    _, _, _, _, hashes, ident, special, pages, limit, width, algorithm, _, bits = struct.unpack_from(">9I4B", cd)
    info = z.read(prefix + "Info.plist")
    check(cd[ident:].split(b"\0", 1)[0].decode() == plistlib.loads(info)["CFBundleIdentifier"], "signed bundle identifier mismatch")
    check(limit == offset and width == 32 and algorithm == 2 and pages == math.ceil(limit / (1 << bits)), "bad SHA-256 code directory")
    for i in range(pages):
        piece = binary[i << bits:min(limit, (i + 1) << bits)]
        check(hashlib.sha256(piece).digest() == cd[hashes+i*width:hashes+(i+1)*width], "code page hash mismatch")
    resources = z.read(prefix + "_CodeSignature/CodeResources")
    seals = {1: info, 2: slots[2], 3: resources}
    seals.update({k: slots[k] for k in (5, 7) if k in slots})
    for k, blob in seals.items():
        check(k <= special and hashlib.sha256(blob).digest() == cd[hashes-k*width:hashes-(k-1)*width], "special slot mismatch")
    check(plistlib.loads(slots[5][8:]) == claims if 5 in slots else not claims, "signed XML entitlements mismatch")
    if claims:
        check(slots[7][8:] == tlv(112, tlv(2, b"\x01") + der_value(claims)), "signed DER entitlements mismatch")
    content = temp / "code-directory"; content.write_bytes(cd)
    signer = temp / "signer.pem"
    subprocess.run(["openssl", "cms", "-verify", "-binary", "-inform", "DER", "-noverify",
                    "-content", str(content), "-signer", str(signer), "-out", "/dev/null"],
                   input=slots[0x10000][8:], capture_output=True, check=True)
    pem = signer.read_bytes()
    check(pem.count(b"BEGIN CERTIFICATE") == 1 and x509.load_pem_x509_certificate(pem).public_bytes(serialization.Encoding.DER) == identity, "unexpected distribution signer")
    for entries in (plistlib.loads(resources)[k] for k in ("files", "files2")):
        for path, entry in entries.items():
            hashes_by_type = entry if isinstance(entry, dict) else {"hash": entry}
            for k, algorithm in (("hash2", "sha256"), ("hash", "sha1")):
                if k in hashes_by_type:
                    check(hashlib.new(algorithm, z.read(prefix+path)).digest() == hashes_by_type[k], "resource seal mismatch")

def verify_archive(path, components, profile, cert, version, build):
    with zipfile.ZipFile(path) as z, tempfile.TemporaryDirectory() as temp:
        check(z.testzip() is None and z.read(APP+"embedded.mobileprovision") == profile, "embedded profile or ZIP mismatch")
        info = plistlib.loads(z.read(APP+"Info.plist"))
        check((info["CFBundleIdentifier"], info["CFBundleShortVersionString"], info["CFBundleVersion"]) == (BUNDLE, version, str(build)), "signed app metadata mismatch")
        for prefix, executable in components:
            verify_binary(z, prefix, executable, cert, CLAIMS if prefix == APP else {}, Path(temp))
