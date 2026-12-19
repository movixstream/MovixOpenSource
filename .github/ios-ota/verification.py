"""Vérifie le profil Apple avant la signature, puis le contenu de l'IPA signée."""
import hashlib
import os
import plistlib
import re
import subprocess
import tempfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from cryptography import x509
from cryptography.hazmat.primitives import serialization
from cryptography.x509.oid import NameOID

APP = "Payload/Movix.app/"
TEAM = os.environ["OTA_TEAM"]
if not re.fullmatch("[A-Z0-9]{10}", TEAM):
    raise ValueError("IOS_OTA_TEAM must be a 10-character Apple Team ID")
BUNDLE = "com.movix.app." + TEAM
APP_ID = TEAM + "." + BUNDLE
NETWORK_EXTENSION = "com.apple.developer.networking.networkextension"
DOMAINS = "com.apple.developer.associated-domains"
REQUIRED = {NETWORK_EXTENSION: ["dns-settings"], DOMAINS: ["applinks:movix.tax"]}
CLAIMS = {**REQUIRED, "application-identifier": APP_ID, "com.apple.developer.team-identifier": TEAM,
          "get-task-allow": False, "keychain-access-groups": [APP_ID]}

MH_MAGIC_64 = bytes.fromhex("cffaedfe")  # Mach-O 64 bits (0xfeedfacf en little-endian, mach-o/loader.h)

def check(ok, message):
    if not ok:
        raise ValueError(message)

def sha(data):
    return hashlib.sha256(data).hexdigest()

def verified_profile(secrets, cert):
    with tempfile.TemporaryDirectory() as temp:
        signer = Path(temp) / "signer.pem"
        root = Path(__file__).with_name("apple-root.pem")
        anchor = x509.load_pem_x509_certificate(root.read_bytes())
        check(sha(anchor.public_bytes(serialization.Encoding.DER)) == "b0b1730ecbc7ff4505142c49f1295e6eda6bcaed7e2c68c5be91b5a11001f024", "Apple root mismatch")
        profile = (secrets / "profile.mobileprovision").read_bytes()
        reply = subprocess.run(["openssl", "cms", "-verify", "-binary", "-inform", "DER", "-purpose", "any",
                                "-CAfile", str(root), "-no-CApath", "-no-CAstore", "-signer", str(signer)],
                               input=profile, capture_output=True, check=True)
        cn = x509.load_pem_x509_certificate(signer.read_bytes()).subject.get_attributes_for_oid(NameOID.COMMON_NAME)[0].value
        check(cn == "Apple iPhone OS Provisioning Profile Signing", "unexpected profile signer")
    info = plistlib.loads(reply.stdout)
    leaf = x509.load_der_x509_certificate(cert)
    check(leaf.subject.get_attributes_for_oid(NameOID.ORGANIZATIONAL_UNIT_NAME)[0].value == TEAM, "wrong Apple team")
    now = datetime.now(timezone.utc)
    # plistlib rend les dates du profil sans fuseau, en UTC.
    created, expires = (info[k].replace(tzinfo=timezone.utc) for k in ("CreationDate", "ExpirationDate"))
    check(created <= now < expires
          and leaf.not_valid_before_utc <= now < leaf.not_valid_after_utc,
          "expired or inactive signing identity")
    check(info["TeamIdentifier"] == [TEAM]
          and info["ApplicationIdentifierPrefix"] == [TEAM]
          and cert in info["DeveloperCertificates"],
          "profile signing identity mismatch")
    allow = info["Entitlements"]
    check("iOS" in info["Platform"]
          and info.get("ProvisionedDevices")
          and not info.get("ProvisionsAllDevices")
          and not info.get("LocalProvision"),
          "expected Ad Hoc profile")
    rights = ("application-identifier", "com.apple.developer.team-identifier", "get-task-allow")
    check(all(allow.get(k) == CLAIMS[k] for k in rights),
          "profile application ID or distribution rights mismatch")
    check("dns-settings" in allow.get(NETWORK_EXTENSION, []), "DNS Settings not allowed")
    domains = allow.get(DOMAINS, [])
    check(domains == "*"
          or isinstance(domains, list) and ("*" in domains or "applinks:movix.tax" in domains),
          "Associated Domains not allowed")
    keychain = allow.get("keychain-access-groups", [])
    check(TEAM + ".*" in keychain or APP_ID in keychain, "keychain group not allowed")
    return profile

def verify_archive(path, profile, version, build):
    with zipfile.ZipFile(path) as z:
        check(z.testzip() is None, "corrupted signed IPA")
        check(z.read(APP + "embedded.mobileprovision") == profile, "embedded profile mismatch")
        info = plistlib.loads(z.read(APP + "Info.plist"))
        metadata = (info["CFBundleIdentifier"], info["CFBundleShortVersionString"], info["CFBundleVersion"])
        check(metadata == (BUNDLE, version, str(build)), "signed app metadata mismatch")
