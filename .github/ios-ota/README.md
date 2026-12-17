# Builds de test sur iPhone (OTA)

Installe sur un iPhone l'app d'une branche du dépôt, ou la dernière release officielle, depuis une page web, sans App Store ni ordinateur. Pour installer, il faut le mot de passe de la page, et l'iPhone doit figurer dans le profil Ad Hoc qui sert à signer.

## Fonctionnement

Le workflow **iOS OTA publish** :

1. récupère l'IPA non signée : celle de la dernière release officielle `ios-v*`, ou le build **iOS unsigned IPA** de la branche demandée, lancé puis attendu s'il n'existe pas encore pour ce commit ;
2. vérifie le profil, le certificat et les entitlements, puis signe l'IPA avec le profil Ad Hoc ;
3. publie la page d'installation sur Cloudflare Pages et la relit en ligne. Les fichiers sont rangés dans un dossier dérivé du mot de passe (PBKDF2, volontairement lent) : la page refait le calcul à partir de ce qui est tapé, et ni le mot de passe ni le nom du dossier ne sont écrits dans la page.

Il tourne toutes les heures pour suivre les releases officielles. Un build de branche est numéroté `<build>.<n>` (55.1, 55.2…) : la release officielle suivante le remplace.

## Configuration

Sans configuration, le workflow s'arrête à sa première étape et ne publie rien. Il y a trois choses à préparer.

### 1. Apple

- Le compte Apple est fixé dans `verification.py` : `TEAM = "VCLF9HXC5M"`. Pour un autre compte, mettre son Team ID à la place.
- L'App ID `com.movix.app.<TEAM>` doit avoir **DNS Settings**, **Associated Domains** (`applinks:movix.tax`) et le groupe de trousseau de l'équipe.
- Un certificat **Apple Distribution** de ce compte, exporté du trousseau en `.p12` (avec un mot de passe) et en `.cer`.
- Un profil **Ad Hoc** pour cet App ID et ce certificat, qui liste les iPhone autorisés. Pour ajouter un iPhone, régénérer le profil puis remplacer `IOS_OTA_PROFILE`.

### 2. Cloudflare Pages

- Créer un projet Pages vide (Direct Upload), par exemple avec `npx wrangler pages project create`. Son adresse doit être exactement `<nom du projet>.pages.dev` : choisir un nom libre.
- Dans le projet, **Custom domains** : ajouter le domaine de la page (par exemple `ios.exemple.com`).
- Créer un jeton d'API avec la permission **Account → Cloudflare Pages → Edit**.

### 3. GitHub

Dans **Settings → Secrets and variables → Actions**. Pour un fichier, la valeur est son contenu en base64 sur une ligne : `base64 < fichier | tr -d '\n'`.

| Nom | Type | Valeur |
|---|---|---|
| `IOS_OTA_P12` | secret | Le `.p12`, en base64 |
| `IOS_OTA_P12_PASSWORD` | secret | Le mot de passe du `.p12`, lui aussi en base64 : `printf '%s' 'mot-de-passe' \| base64` |
| `IOS_OTA_CERT` | secret | Le `.cer` du même certificat, en base64 |
| `IOS_OTA_PROFILE` | secret | Le profil `.mobileprovision`, en base64 |
| `IOS_OTA_PASSWORD` | secret | Le mot de passe à taper sur la page pour installer, en clair, 20 caractères minimum. Prendre 4 ou 5 mots tirés au hasard (`cheval-agrafe-nuage-pivoine`), pas une phrase connue : la page n'a pas de limite d'essais |
| `CLOUDFLARE_API_TOKEN` | secret | Le jeton Cloudflare de l'étape 2 |
| `CLOUDFLARE_ACCOUNT_ID` | secret | L'identifiant du compte Cloudflare |
| `IOS_OTA_DOMAIN` | variable | Le domaine ajouté au projet Pages, sans `https://` |
| `IOS_OTA_PAGES_PROJECT` | variable | Le nom du projet Pages |

GitHub ne lance le workflow, à l'heure comme à la main, que s'il se trouve sur la branche par défaut.

## Tester une branche

1. Pousser la branche sur le dépôt.
2. **Actions → iOS OTA publish → Run workflow** : source `fork`, puis le nom de la branche.
3. Sur l'iPhone, ouvrir `https://<IOS_OTA_DOMAIN>` dans Safari, entrer le mot de passe, puis toucher **Installer ou mettre à jour Movix**.

La source `officiel` republie la dernière release officielle, pour revenir à la version normale.

## Fichiers

| Fichier | Rôle |
|---|---|
| `../workflows/ios-ota-publish.yml` | Déclenchement, récupération de l'IPA, secrets |
| `publish.py` | Signature, page, manifestes, déploiement et vérification en ligne |
| `verification.py` | Contrôle du profil, du certificat jusqu'à la racine Apple, des entitlements et des signatures |
| `site/` | Page d'installation et icônes |
| `apple-root.pem` | Certificat racine public d'Apple, pour cette vérification |
