"""Signe une IPA Movix avec le profil Ad Hoc et publie la page d'installation OTA.

Rien n'est gardé entre deux exécutions : ce qui est publié est relu sur le site
lui-même (release.json).

    publish.py officiel
    publish.py fork --ipa IPA --repo OWNER/REPO --commit SHA [--ref BRANCHE]
"""
import argparse
import base64
import copy
import hashlib
import json
import os
import plistlib
import re
import shutil
import stat
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.serialization import pkcs12

from verification import APP, BUNDLE, CLAIMS, MH_MAGIC_64, REQUIRED, check, sha, verified_profile, verify_archive

HERE = Path(__file__).resolve().parent
SECRETS = Path(os.environ["OTA_SECRETS"])
# Secrets retirés de l'environnement : zsign n'en hérite pas, et deploy() ne redonne à Wrangler que ceux de Cloudflare.
PASSWORD = os.environ.pop("OTA_PASSWORD").strip()
P12_PASSWORD = base64.b64decode(os.environ.pop("P12_PASSWORD"))
TOKEN = os.environ.pop("CLOUDFLARE_API_TOKEN").strip()
ACCOUNT = os.environ.pop("CLOUDFLARE_ACCOUNT_ID").strip()
GITHUB_TOKEN = os.environ.pop("GITHUB_TOKEN").strip()
# Dossier des fichiers : dérivé lentement du mot de passe (la page refait le calcul), pour qu'une adresse
# qui fuit ne permette pas de retrouver le mot de passe en essayant des milliards de candidats.
FOLDER = hashlib.pbkdf2_hmac("sha256", PASSWORD.encode(), b"movix-ota-dossier", 600_000).hex()
DOMAIN = os.environ["OTA_DOMAIN"]
PROJECT = os.environ["OTA_PAGES_PROJECT"]
HOST = PROJECT + ".pages.dev"
OFFICIAL = "movixstream/MovixOpenSource"
ENTITLEMENTS = "app/ios/Movix/Movix.entitlements"
MIB = 1024 * 1024
HEADERS = """/*
  Referrer-Policy: no-referrer
  X-Robots-Tag: noindex, nofollow
  X-Content-Type-Options: nosniff
/
  Cache-Control: no-cache
/release.json
  Cache-Control: no-cache
/movix/fichiers/:code/:release/manifest.plist
  Content-Type: application/xml
/movix/fichiers/:code/:release/manifest-pages.plist
  Content-Type: application/xml
/movix/fichiers/:code/:release/Movix.ipa
  Content-Type: application/octet-stream
"""


def read_url(url, limit, headers=None):
    request = urllib.request.Request(url, headers={"User-Agent": "Movix-OTA/1", **(headers or {})})
    with urllib.request.urlopen(request, timeout=40) as response:
        result = response.read(limit + 1)
    check(len(result) <= limit, "download too large")
    return result


def version_tuple(version):
    check(re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version), "unexpected release version")
    return tuple(map(int, version.split(".")))


def latest_release():
    # Une seule page : les 100 releases les plus récentes. Appel authentifié : un appel anonyme
    # partage la limite de débit de l'adresse IP du runner et échoue parfois en 403.
    api = f"https://api.github.com/repos/{OFFICIAL}/releases?per_page=100"
    releases = json.loads(read_url(api, 8 * MIB, {"Authorization": "Bearer " + GITHUB_TOKEN}))
    latest = None
    for release in releases:
        tag = release["tag_name"]
        if release["draft"] or release["prerelease"] or not re.fullmatch(r"ios-v[0-9]+\.[0-9]+\.[0-9]+", tag):
            continue
        if latest is None or version_tuple(tag[5:]) > version_tuple(latest["tag_name"][5:]):
            latest = release
    check(latest is not None, "no stable iOS release")
    assets = {asset["name"]: asset for asset in latest["assets"]}
    tag = latest["tag_name"]
    name = "Movix-unsigned.ipa"
    base = f"https://github.com/{OFFICIAL}/releases/download/{tag}/"
    check(name in assets and name + ".sha256" in assets, "missing release asset")
    checksum = read_url(base + name + ".sha256", 4096).decode().strip()
    match = re.fullmatch(r"([0-9a-fA-F]{64})\s+\*?Movix-unsigned\.ipa", checksum)
    check(match, "invalid official SHA-256 file")
    digest = match.group(1).lower()
    if assets[name].get("digest"):
        check(assets[name]["digest"] == "sha256:" + digest, "GitHub digest disagrees with release")
    return tag[5:], digest, base + name


def published():
    """Ce que la page sert aujourd'hui, ou None avant la première publication."""
    try:
        return json.loads(read_url(f"https://{DOMAIN}/release.json?check={int(time.time())}", 65536,
                                   {"Cache-Control": "no-cache"}))
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return None
        raise


def bundle_info(ipa):
    with zipfile.ZipFile(ipa) as archive:
        info = plistlib.loads(archive.read(APP + "Info.plist"))
    version = info["CFBundleShortVersionString"]
    version_tuple(version)
    build = str(info["CFBundleVersion"])
    check(build.isdigit(), "non-numeric build")
    return version, int(build)


def prepare_input(work, source, build):
    """Contrôle l'IPA non signée et la réécrit avec l'identifiant et le build à signer."""
    output = work / "renamed.ipa"
    with zipfile.ZipFile(source) as incoming, zipfile.ZipFile(output, "w") as rewritten:
        components = set()
        native_files = set()
        seen = set()
        check(sum(i.file_size for i in incoming.infolist()) < 512 * MIB, "unpacked app exceeds temporary storage budget")
        for entry in incoming.infolist():
            name = entry.filename
            parts = name.rstrip("/").split("/")
            check(parts[0] == "Payload"
                  and not any(p in ("", ".", "..") for p in parts)
                  and "\\" not in name
                  and name not in seen
                  and not stat.S_ISLNK(entry.external_attr >> 16),
                  "unsupported ZIP entry")
            seen.add(name)
            check(len(parts) == 1 or parts[1] == "Movix.app", "expected a single Movix.app")
            nested = (p.endswith((".appex", ".xpc", ".dylib")) or p.endswith(".app") and n != 1
                      for n, p in enumerate(parts))
            check(not any(nested), "new nested component requires a signing review")
            data = incoming.read(entry)
            # Mach-O 64 bits, ou binaire universel (cafebabe, cafebabf).
            if data[:4] in (MH_MAGIC_64, bytes.fromhex("cafebabe"), bytes.fromhex("cafebabf")):
                native_files.add(name)
            if name == APP + "Info.plist":
                info = plistlib.loads(data)
                check(info["CFBundleIdentifier"] == "com.movix.app", "unexpected bundle identifier")
                info["CFBundleIdentifier"] = BUNDLE
                info["CFBundleVersion"] = build
                data = plistlib.dumps(info, fmt=plistlib.FMT_BINARY if data.startswith(b"bplist00") else plistlib.FMT_XML, sort_keys=False)
            if name == APP + "Info.plist" or name.endswith(".framework/Info.plist"):
                executable = plistlib.loads(data)["CFBundleExecutable"]
                check("/" not in executable and executable not in (".", ".."), "invalid executable name")
                components.add((name.rsplit("/", 1)[0] + "/", executable))
            rewritten.writestr(copy.copy(entry), data)
        check(native_files == {p + n for p, n in components}, "unrecognized or missing Mach-O component")
        check(APP + "Info.plist" in seen and APP + "main.jsbundle" in seen, "incomplete iOS release")
    return output, sorted(components)


def sign(work, renamed, key, cert):
    certificate = work / "distribution.cer"
    certificate.write_bytes(cert)
    # La clé déchiffrée n'est jamais écrite sur le disque : zsign la lit par memfd.
    with os.fdopen(os.memfd_create("movix-key"), "w+b") as priv:
        priv.write(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
        priv.flush()
        priv.seek(0)
        claims = work / "entitlements.plist"
        claims.write_bytes(plistlib.dumps(CLAIMS))
        signed = work / "zsign.ipa"
        result = subprocess.run(["zsign", "-f", "-k", f"/proc/self/fd/{priv.fileno()}", "-c", str(certificate),
                                 "-m", str(SECRETS / "profile.mobileprovision"), "-e", str(claims), "-t", str(work),
                                 "-o", str(signed), str(renamed)],
                                cwd=work, pass_fds=(priv.fileno(),), capture_output=True, timeout=240)
        check(result.returncode == 0 and signed.is_file(), "zsign failed")
    return signed


def repack_signed(original, signed, output, components):
    """Réécrit l'IPA de zsign avec les attributs d'origine, si seuls les exécutables, CodeResources et le profil ont changé."""
    executables = {prefix + name for prefix, name in components}
    additions = {prefix + "_CodeSignature/CodeResources" for prefix, _ in components} | {APP + "embedded.mobileprovision"}
    with zipfile.ZipFile(original) as before, zipfile.ZipFile(signed) as after, zipfile.ZipFile(output, "w") as out:
        originals = {i.filename: i for i in before.infolist()}
        newfiles = {i.filename for i in after.infolist() if not i.is_dir()}
        priorfiles = {n for n, i in originals.items() if not i.is_dir()}
        check(newfiles == priorfiles | additions, "signer altered file inventory")
        for entry in after.infolist():
            ref = originals.get(entry.filename)
            data = after.read(entry)
            if ref and not ref.is_dir() and entry.filename not in (executables | additions):
                check(data == before.read(ref), "application resource changed while signing")
            fixed = copy.copy(entry)
            fixed.create_system = 3  # Unix : external_attr porte le mode du fichier
            # Ajout de zsign : 644, ou 755 avec l'attribut MS-DOS de dossier (16).
            fixed.external_attr = ref.external_attr if ref else (((0o40755 if entry.is_dir() else 0o100644) << 16) | (16 if entry.is_dir() else 0))
            out.writestr(fixed, data, compress_type=zipfile.ZIP_STORED if entry.is_dir() else zipfile.ZIP_DEFLATED, compresslevel=6)
    check(output.stat().st_size <= 25 * MIB, "IPA exceeds the Cloudflare Pages per-file limit")


def make_site(site, ipa, version, build):
    signed_sha = sha(ipa.read_bytes())
    release = f"{version}-{build}-{signed_sha[:12]}"
    assets = site / "movix" / "fichiers" / FOLDER / release
    assets.mkdir(parents=True)
    shutil.copyfile(ipa, assets / "Movix.ipa")
    for icon in ("icon-57.png", "icon-512.png"):
        shutil.copyfile(HERE / "site" / icon, assets / icon)
    shutil.copyfile(HERE / "site" / "icon-512.png", site / "movix" / "movix.png")
    for filename, host in (("manifest.plist", DOMAIN), ("manifest-pages.plist", HOST)):
        base = f"https://{host}/movix/fichiers/{FOLDER}/{release}/"
        item = {
            "assets": [{"kind": "software-package", "url": base + "Movix.ipa"},
                       {"kind": "display-image", "url": base + "icon-57.png"},
                       {"kind": "full-size-image", "url": base + "icon-512.png"}],
            "metadata": {"bundle-identifier": BUNDLE, "bundle-version": build, "kind": "software", "title": "Movix"},
        }
        (assets / filename).write_bytes(plistlib.dumps({"items": [item]}))
    html = (HERE / "site" / "installer.html").read_text(encoding="utf-8")
    for key, value in (("__RELEASE__", release), ("__VERSION__", version), ("__BUILD__", build),
                       ("__DOMAIN__", DOMAIN), ("__PAGES_HOST__", HOST)):
        check(key in html, "unrecognized landing page template")
        html = html.replace(key, value)
    (site / "index.html").write_text(html, encoding="utf-8")
    # Sans 404.html, Pages répond index.html en 200 à tout chemin : la page accepterait n'importe quel mot de passe.
    shutil.copyfile(HERE / "site" / "404.html", site / "404.html")
    (site / "_headers").write_text(HEADERS)
    return {"version": version, "build": build, "release": release, "signed_sha": signed_sha}


def verify_live(meta):
    path = f"/movix/fichiers/{FOLDER}/{meta['release']}/"
    fresh = {"Cache-Control": "no-cache"}
    for host, manifest_name in ((HOST, "manifest-pages.plist"), (DOMAIN, "manifest.plist")):
        base = f"https://{host}"
        html = read_url(f"{base}/?check={meta['release']}", 524288, fresh)
        check(meta["release"].encode() in html, "production page still on previous release")
        manifest = plistlib.loads(read_url(base + path + manifest_name, 65536, fresh))
        item, = manifest["items"]
        package, = [a for a in item["assets"] if a["kind"] == "software-package"]
        check(item["metadata"]["bundle-identifier"] == BUNDLE
              and item["metadata"]["bundle-version"] == meta["build"]
              and package["url"] == base + path + "Movix.ipa",
              "production manifest mismatch")
        check(sha(read_url(base + path + "Movix.ipa", 25 * MIB, fresh)) == meta["signed_sha"], "production IPA SHA-256 mismatch")


def deploy(site, meta):
    # Le projet doit exister et répondre sur <projet>.pages.dev ; le déploiement va sur sa branche de production.
    api = f"https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}/pages/projects/{PROJECT}"
    cfg = json.loads(read_url(api, 2 * MIB, {"Authorization": "Bearer " + TOKEN}))["result"]
    check(cfg["name"] == PROJECT and cfg["subdomain"] == HOST, "wrong Pages project")
    branch = cfg["production_branch"]
    check(isinstance(branch, str) and branch, "missing production branch")
    env = dict(os.environ, CLOUDFLARE_API_TOKEN=TOKEN, CLOUDFLARE_ACCOUNT_ID=ACCOUNT, WRANGLER_SEND_METRICS="false")
    # Hors du dépôt : Wrangler ne lit ni Git ni functions/.
    result = subprocess.run(["wrangler", "pages", "deploy", str(site), "--project-name", PROJECT, "--branch", branch,
                             "--commit-message", f"Movix iOS {meta['version']} ({meta['build']})"],
                            env=env, cwd=tempfile.gettempdir(), capture_output=True, timeout=420)
    if result.returncode:
        # La sortie de Wrangler peut contenir le chemin privé : seuls les codes d'erreur sont affichés.
        codes = re.findall(r"\[code: ([0-9]+)\]", (result.stderr + result.stdout).decode(errors="replace"))
        raise RuntimeError("Wrangler deployment failed" + (" (Cloudflare " + ", ".join(codes) + ")" if codes else ""))
    for delay in (1, 3, 7, 15, 30, 60):
        time.sleep(delay)
        try:
            verify_live(meta)
            break
        except (ValueError, OSError) as exc:
            last = exc
    else:
        raise RuntimeError("Cloudflare accepted deployment; public verification failed") from last
    print(f"production vérifiée : {meta['version']} ({meta['build']}), SHA-256 {meta['signed_sha']}")


def publish(raw, version, build, entitlements_url, origin):
    actual = plistlib.loads(read_url(entitlements_url, 65536))
    check(actual == REQUIRED, "entitlements changed; review before signing")
    key, leaf, _ = pkcs12.load_key_and_certificates((SECRETS / "distribution.p12").read_bytes(), P12_PASSWORD)
    check(key.public_key().public_numbers() == leaf.public_key().public_numbers(), "P12 key does not match its certificate")
    cert = leaf.public_bytes(serialization.Encoding.DER)
    profile = verified_profile(SECRETS, cert)
    with tempfile.TemporaryDirectory() as temp:
        work = Path(temp)
        renamed, components = prepare_input(work, raw, build)
        signed = sign(work, renamed, key, cert)
        output = work / "verified.ipa"
        repack_signed(renamed, signed, output, components)
        verify_archive(output, profile, version, build)
        site = work / "site"
        meta = {**make_site(site, output, version, build), **origin}
        (site / "release.json").write_text(json.dumps(meta, sort_keys=True))
        print(f"signé et vérifié : {version} ({build}), {len(components)} exécutables")
        deploy(site, meta)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source", choices=("officiel", "fork"))
    parser.add_argument("--ipa")
    parser.add_argument("--repo")
    parser.add_argument("--commit")
    parser.add_argument("--ref")
    args = parser.parse_args()
    # Le dossier ne résiste aux essais en ligne que si le mot de passe est long et aléatoire.
    check(len(PASSWORD) >= 20, "IOS_OTA_PASSWORD must be at least 20 characters")

    current = published()
    print("publié : " + (f"{current['version']} ({current['build']}, {current['source']})" if current else "aucun release.json"))
    with tempfile.TemporaryDirectory() as temp:
        raw = Path(temp) / "source.ipa"
        if args.source == "officiel":
            version, digest, url = latest_release()
            print(f"dernière release officielle : {version}")
            data = read_url(url, 128 * MIB)
            check(sha(data) == digest, "official IPA SHA-256 mismatch")
            raw.write_bytes(data)
            ipa_version, build = bundle_info(raw)
            check(ipa_version == version, "release metadata mismatch")
            publish(raw, version, str(build), f"https://raw.githubusercontent.com/{OFFICIAL}/ios-v{version}/{ENTITLEMENTS}",
                    {"source": "officiel", "source_sha": digest, "commit": "ios-v" + version})
        else:
            check(args.ipa
                  and args.repo
                  and re.fullmatch(r"[0-9a-f]{40}", args.commit or ""),
                  "fork needs --ipa, --repo and --commit")
            shutil.copyfile(args.ipa, raw)
            version, base = bundle_info(raw)
            check(current is None or version_tuple(version) >= version_tuple(current["version"]),
                  "fork build older than the published version")
            # <build>.<n> : au-dessus du build officiel de la même version, sous le suivant.
            same = current and current["version"] == version and re.fullmatch(rf"{base}\.([0-9]+)", current["build"])
            build = f"{base}.{int(same.group(1)) + 1 if same else 1}"
            publish(raw, version, build, f"https://raw.githubusercontent.com/{args.repo}/{args.commit}/{ENTITLEMENTS}",
                    {"source": "fork", "source_sha": sha(raw.read_bytes()), "commit": args.commit, "ref": args.ref})


if __name__ == "__main__":
    main()
