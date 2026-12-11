# Builds de test sur iPhone (OTA)

Installe sur un iPhone l'app d'une branche du dépôt, ou la dernière release officielle, depuis une page web, sans App Store ni ordinateur. L'iPhone doit figurer dans le profil Ad Hoc qui sert à signer.

## Fonctionnement

Le workflow **iOS OTA publish** :

1. récupère l'IPA non signée : celle de la dernière release officielle `ios-v*`, ou le build **iOS unsigned IPA** de la branche demandée, lancé puis attendu s'il n'existe pas encore pour ce commit ;
2. vérifie le profil, le certificat et les entitlements, puis signe l'IPA avec le profil Ad Hoc ;
3. publie la page d'installation sur Cloudflare Pages et la relit en ligne.

Il tourne toutes les heures pour suivre les releases officielles. Un build de branche est numéroté `<build>.<n>` (55.1, 55.2…) : la release officielle suivante le remplace.

## Configuration

Le compte Apple est fixé dans `verification.py` (`TEAM`). L'App ID `com.movix.app.<TEAM>` doit avoir DNS Settings, Associated Domains (`applinks:movix.tax`) et le groupe de trousseau de l'équipe, et le profil Ad Hoc doit les couvrir. Pour un autre compte, changer `TEAM`.

Les secrets et variables se règlent dans **Settings → Secrets and variables → Actions**. Tant qu'un élément manque, le workflow ne publie rien. GitHub ne lance le workflow, à l'heure comme à la main, que s'il se trouve sur la branche par défaut.

| Nom | Type | Contenu |
|---|---|---|
| `IOS_OTA_P12` | secret | Certificat de distribution `.p12`, en base64 |
| `IOS_OTA_P12_PASSWORD` | secret | Mot de passe du `.p12`, en base64 |
| `IOS_OTA_CERT` | secret | Le même certificat au format `.cer`, en base64 |
| `IOS_OTA_PROFILE` | secret | Profil Ad Hoc `.mobileprovision` listant les iPhone autorisés, en base64 |
| `IOS_OTA_CODE` | secret | 32 caractères parmi `A-Z a-z 0-9 _ -`, qui rendent l'adresse des fichiers impossible à deviner |
| `CLOUDFLARE_API_TOKEN` | secret | Jeton Cloudflare autorisé à déployer sur Pages |
| `CLOUDFLARE_ACCOUNT_ID` | secret | Identifiant du compte Cloudflare |
| `IOS_OTA_DOMAIN` | variable | Domaine de la page, relié au projet Pages |
| `IOS_OTA_PAGES_PROJECT` | variable | Nom du projet Cloudflare Pages |

## Tester une branche

1. Pousser la branche sur le dépôt.
2. **Actions → iOS OTA publish → Run workflow** : source `fork`, puis le nom de la branche.
3. Sur l'iPhone, ouvrir `https://<IOS_OTA_DOMAIN>` dans Safari et toucher **Installer ou mettre à jour Movix**.

La source `officiel` republie la dernière release officielle, pour revenir à la version normale.

## Fichiers

| Fichier | Rôle |
|---|---|
| `../workflows/ios-ota-publish.yml` | Déclenchement, récupération de l'IPA, secrets |
| `publish.py` | Signature, page, manifestes, déploiement et vérification en ligne |
| `verification.py` | Contrôle du profil, du certificat jusqu'à la racine Apple, des entitlements et des signatures |
| `site/` | Page d'installation et icônes |
| `apple-root.pem` | Certificat racine public d'Apple, pour cette vérification |
