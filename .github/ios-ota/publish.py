"""Signe une IPA Movix avec le profil Ad Hoc et publie la page d'installation OTA.

Repris du service movix-ota-updater qui tournait en Docker sur le serveur :
mêmes contrôles du profil et des signatures (verification.py), mêmes
manifestes, même page. Rien n'est gardé entre deux exécutions : ce qui est
publié est relu sur le site lui-même (release.json).

    publish.py officiel [--force]
    publish.py fork --ipa IPA --repo OWNER/REPO --commit SHA [--ref BRANCHE]
"""
import argparse
import contextlib
import copy
import http.client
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

from verification import APP, BUNDLE, CLAIMS, REQUIRED, check, sha, verified_profile, verify_archive

HERE = Path(__file__).resolve().parent
SECRETS = Path(os.environ["OTA_SECRETS"])
CODE = os.environ["OTA_CODE"].strip()
DOMAIN = os.environ["OTA_DOMAIN"]
PROJECT = os.environ["OTA_PAGES_PROJECT"]
ACCOUNT = os.environ["CLOUDFLARE_ACCOUNT_ID"].strip()
TOKEN = os.environ["CLOUDFLARE_API_TOKEN"].strip()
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
/movix/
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
    url = f"https://api.github.com/repos/{OFFICIAL}/releases?per_page=100&page="
    latest = None
    page = 1
    while True:
        releases = json.loads(read_url(url + str(page), 8 * MIB))
        for release in releases:
            tag = release["tag_name"]
            if release["draft"] or release["prerelease"] or not re.fullmatch(r"ios-v[0-9]+\.[0-9]+\.[0-9]+", tag):
                continue
            if latest is None or version_tuple(tag[5:]) > version_tuple(latest["tag_name"][5:]):
                latest = release
        if len(releases) < 100:
            break
        page += 1
    check(latest is not None, "no stable iOS release")
    assets = {asset["name"]: asset for asset in latest["assets"]}
    tag = latest["tag_name"]
    name = "Movix-unsigned.ipa"
    base = f"https://github.com/{OFFICIAL}/releases/download/{tag}/"
    for filename in (name, name + ".sha256"):
        check(assets[filename]["browser_download_url"] == base + filename, "unexpected GitHub asset URL")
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


def official_needed(current, version, digest):
    if current is None or version_tuple(version) > version_tuple(current["version"]):
        return True
    if version == current["version"] and current["source"] == "officiel":
        check(current["source_sha"] == digest, "published release was replaced upstream")
    # Un build du fork reste en place jusqu'à la release officielle suivante.
    return False


def bundle_info(ipa):
    with zipfile.ZipFile(ipa) as archive:
        info = plistlib.loads(archive.read(APP + "Info.plist"))
    version = info["CFBundleShortVersionString"]
    version_tuple(version)
    build = str(info["CFBundleVersion"])
    check(build.isdigit(), "non-numeric build")
    return version, int(build)


def prepare_input(work, source, version, build):
    output = work / "renamed.ipa"
    with zipfile.ZipFile(source) as incoming, zipfile.ZipFile(output, "w") as rewritten:
        components = set()
        native_files = set()
        seen = set()
        check(sum(i.file_size for i in incoming.infolist()) < 512 * MIB, "unpacked app exceeds temporary storage budget")
        for entry in incoming.infolist():
            name = entry.filename
            parts = name.rstrip("/").split("/")
            check(parts[0] == "Payload" and not any(p in ("", ".", "..") for p in parts) and "\\" not in name
                  and name not in seen and not stat.S_ISLNK(entry.external_attr >> 16), "unsupported ZIP entry")
            seen.add(name)
            check(len(parts) == 1 or parts[1] == "Movix.app", "expected a single Movix.app")
            check(not any(p.endswith((".appex", ".xpc", ".dylib")) or p.endswith(".app") and n != 1 for n, p in enumerate(parts)),
                  "new nested component requires a signing review")
            data = incoming.read(entry)
            if data[:4] in (bytes.fromhex("cffaedfe"), bytes.fromhex("cafebabe"), bytes.fromhex("cafebabf")):
                native_files.add(name)
            if name == APP + "Info.plist":
                info = plistlib.loads(data)
                check(info["CFBundleIdentifier"] in ("com.movix.app", BUNDLE) and info["CFBundleShortVersionString"] == version,
                      "release metadata mismatch")
                info["CFBundleIdentifier"] = BUNDLE
                info["CFBundleVersion"] = build
                data = plistlib.dumps(info, fmt=plistlib.FMT_BINARY if data.startswith(b"bplist00") else plistlib.FMT_XML, sort_keys=False)
            if name == APP + "Info.plist" or name.endswith(".framework/Info.plist"):
                executable = plistlib.loads(data)["CFBundleExecutable"]
                check("/" not in executable and executable not in (".", ".."), "invalid executable name")
                components.add((name.rsplit("/", 1)[0] + "/", executable))
            rewritten.writestr(copy.copy(entry), data)
        check(native_files == {p + n for p, n in components}, "unrecognized or missing Mach-O component")
        check(APP + "Info.plist" in seen and APP + "main.jsbundle" in seen and all(p + n in seen for p, n in components),
              "incomplete iOS release")
    return output, sorted(components)


def sign(work, renamed, cert):
    p12 = (SECRETS / "distribution.p12").read_bytes()
    password = (SECRETS / "p12-password").read_bytes()
    key, leaf, _ = pkcs12.load_key_and_certificates(p12, password)
    check(leaf.public_bytes(serialization.Encoding.DER) == cert
          and key.public_key().public_numbers() == leaf.public_key().public_numbers(), "P12 does not match allowed certificate")
    # memfd garde la clé déchiffrée en mémoire : ni fichier, ni mot de passe en argument.
    with os.fdopen(os.memfd_create("movix-key"), "w+b") as priv:
        priv.write(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
        priv.flush()
        priv.seek(0)
        claims = work / "entitlements.plist"
        claims.write_bytes(plistlib.dumps(CLAIMS))
        signed = work / "zsign.ipa"
        result = subprocess.run(["zsign", "-f", "-k", f"/proc/self/fd/{priv.fileno()}", "-c", str(SECRETS / "distribution.cer"),
                                 "-m", str(SECRETS / "profile.mobileprovision"), "-e", str(claims), "-t", str(work),
                                 "-o", str(signed), str(renamed)],
                                cwd=work, pass_fds=(priv.fileno(),), capture_output=True, timeout=240)
        check(result.returncode == 0 and signed.is_file(), "zsign failed")
    return signed


def normalized(original, signed, output, components):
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
            fixed.create_system = 3
            fixed.external_attr = ref.external_attr if ref else (((0o40755 if entry.is_dir() else 0o100644) << 16) | (16 if entry.is_dir() else 0))
            out.writestr(fixed, data, compress_type=zipfile.ZIP_STORED if entry.is_dir() else zipfile.ZIP_DEFLATED, compresslevel=6)
    check(output.stat().st_size <= 25 * MIB, "IPA exceeds the Cloudflare Pages per-file limit")


def write_root_installer(site, html):
    """La racine du domaine personnel installe directement, sans le code dans l'URL."""
    gate = "const code = location.hash.slice(1);\nif (/^[A-Za-z0-9_-]{32}$/.test(code)) {"
    check(html.count(gate) == 1, "unrecognized private installer gate")
    root_html = html.replace(gate, f"const code = '{CODE}';\n{{")
    check(root_html.count('src="movix.png"') == 1, "unrecognized installer icon")
    root_html = root_html.replace('src="movix.png"', 'src="/movix/movix.png"', 1)
    root_html = root_html.replace("Ouvre le lien privé d’installation", "Ouvre cette page")
    (site / "index.html").write_text(root_html, encoding="utf-8")


def make_site(site, ipa, version, build):
    signed_sha = sha(ipa.read_bytes())
    release = f"{version}-{build}-{signed_sha[:12]}"
    assets = site / "movix" / "fichiers" / CODE / release
    assets.mkdir(parents=True)
    shutil.copyfile(ipa, assets / "Movix.ipa")
    for icon in ("icon-57.png", "icon-512.png"):
        shutil.copyfile(HERE / "site" / icon, assets / icon)
    shutil.copyfile(HERE / "site" / "movix.png", site / "movix" / "movix.png")
    for filename, host in (("manifest.plist", DOMAIN), ("manifest-pages.plist", HOST)):
        base = f"https://{host}/movix/fichiers/{CODE}/{release}/"
        item = {
            "assets": [{"kind": "software-package", "url": base + "Movix.ipa"},
                       {"kind": "display-image", "url": base + "icon-57.png"},
                       {"kind": "full-size-image", "url": base + "icon-512.png"}],
            "metadata": {"bundle-identifier": BUNDLE, "bundle-version": build, "kind": "software", "title": "Movix"},
        }
        (assets / filename).write_bytes(plistlib.dumps({"items": [item]}))
    html = (HERE / "site" / "installer.html").read_text(encoding="utf-8").replace("\r\n", "\n")
    for key, value in (("__RELEASE__", release), ("__VERSION__", version), ("__BUILD__", build),
                       ("__DOMAIN__", DOMAIN), ("__PAGES_HOST__", HOST)):
        check(key in html, "unrecognized landing page template")
        html = html.replace(key, value)
    (site / "movix" / "index.html").write_text(html, encoding="utf-8")
    write_root_installer(site, html)
    shutil.copyfile(HERE / "site" / "404.html", site / "404.html")
    (site / "_headers").write_text(HEADERS)
    return {"version": version, "build": build, "release": release, "signed_sha": signed_sha}


def verify_live(meta):
    path = f"/movix/fichiers/{CODE}/{meta['release']}/"

    def get(connection, resource, limit):
        # Sans User-Agent, Cloudflare peut refuser les requêtes venues d'un datacenter.
        connection.request("GET", resource, headers={"User-Agent": "Movix-OTA/1", "Cache-Control": "no-cache",
                                                     "Accept-Encoding": "identity"})
        response = connection.getresponse()
        data = response.read(limit + 1)
        check(response.status == 200 and len(data) <= limit,
              f"production asset unavailable (HTTP {response.status} on {connection.host})")
        return data

    for host, page, manifest_name in ((HOST, "/movix/", "manifest-pages.plist"), (DOMAIN, "/", "manifest.plist")):
        with contextlib.closing(http.client.HTTPSConnection(host, timeout=25)) as connection:
            html = get(connection, page + "?check=" + meta["release"], 524288)
            check(meta["release"].encode() in html, "production page still on previous release")
            check(page != "/" or b"location.hash" not in html, "public root installer page mismatch")
            manifest = plistlib.loads(get(connection, path + manifest_name, 65536))
            item, = manifest["items"]
            package, = [a for a in item["assets"] if a["kind"] == "software-package"]
            check(item["metadata"]["bundle-identifier"] == BUNDLE and item["metadata"]["bundle-version"] == meta["build"]
                  and package["url"] == f"https://{host}{path}Movix.ipa", "production manifest mismatch")
            check(sha(get(connection, path + "Movix.ipa", 25 * MIB)) == meta["signed_sha"], "production IPA SHA-256 mismatch")


def deploy(site, meta):
    # Lit la branche de production du projet nommé ; ne crée jamais de projet.
    api = f"https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}/pages/projects/{PROJECT}"
    cfg = json.loads(read_url(api, 2 * MIB, {"Authorization": "Bearer " + TOKEN}))["result"]
    check(cfg["name"] == PROJECT and cfg["subdomain"] == HOST, "wrong Pages project")
    branch = cfg["production_branch"]
    check(isinstance(branch, str) and branch, "missing production branch")
    env = dict(os.environ, CLOUDFLARE_API_TOKEN=TOKEN, CLOUDFLARE_ACCOUNT_ID=ACCOUNT, WRANGLER_SEND_METRICS="false", CI="true")
    result = subprocess.run(["wrangler", "pages", "deploy", str(site), "--project-name", PROJECT, "--branch", branch,
                             "--commit-dirty=true", "--commit-message", f"Movix iOS {meta['version']} ({meta['build']})"],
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
    profile, cert = verified_profile(SECRETS)
    with tempfile.TemporaryDirectory() as temp:
        work = Path(temp)
        renamed, components = prepare_input(work, raw, version, build)
        signed = sign(work, renamed, cert)
        output = work / "verified.ipa"
        normalized(renamed, signed, output, components)
        verify_archive(output, components, profile, cert, version, build)
        site = work / "site"
        meta = {**make_site(site, output, version, build), **origin}
        (site / "release.json").write_text(json.dumps(meta, sort_keys=True))
        print(f"signé et vérifié : {version} ({build}), {len(components)} exécutables")
        deploy(site, meta)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source", choices=("officiel", "fork"))
    parser.add_argument("--force", action="store_true", help="officiel : republier même sans nouvelle version")
    parser.add_argument("--ipa")
    parser.add_argument("--repo")
    parser.add_argument("--commit")
    parser.add_argument("--ref")
    args = parser.parse_args()
    check(re.fullmatch(r"[A-Za-z0-9_-]{32}", CODE), "unexpected installer code")

    current = published()
    print("publié : " + (f"{current['version']} ({current['build']}, {current['source']})" if current else "aucun release.json"))
    with tempfile.TemporaryDirectory() as temp:
        raw = Path(temp) / "source.ipa"
        if args.source == "officiel":
            version, digest, url = latest_release()
            print(f"dernière release officielle : {version}")
            if not args.force and not official_needed(current, version, digest):
                print("rien à publier")
                return
            data = read_url(url, 128 * MIB)
            check(sha(data) == digest, "official IPA SHA-256 mismatch")
            raw.write_bytes(data)
            ipa_version, build = bundle_info(raw)
            check(ipa_version == version, "release metadata mismatch")
            publish(raw, version, str(build), f"https://raw.githubusercontent.com/{OFFICIAL}/ios-v{version}/{ENTITLEMENTS}",
                    {"source": "officiel", "source_sha": digest, "commit": "ios-v" + version})
        else:
            check(args.ipa and args.repo and re.fullmatch(r"[0-9a-f]{40}", args.commit or ""), "fork needs --ipa, --repo and --commit")
            shutil.copyfile(args.ipa, raw)
            version, base = bundle_info(raw)
            check(current is None or version_tuple(version) >= version_tuple(current["version"]), "fork build older than the published version")
            # <build>.<n> : au-dessus du build officiel de la même version, sous le suivant.
            same = current and current["version"] == version and re.fullmatch(rf"{base}\.([0-9]+)", current["build"])
            build = f"{base}.{int(same.group(1)) + 1 if same else 1}"
            publish(raw, version, build, f"https://raw.githubusercontent.com/{args.repo}/{args.commit}/{ENTITLEMENTS}",
                    {"source": "fork", "source_sha": sha(raw.read_bytes()), "commit": args.commit, "ref": args.ref})


if __name__ == "__main__":
    main()
