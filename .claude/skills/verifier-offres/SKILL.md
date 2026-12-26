---
name: verifier-offres
description: Vérification de couverture (à lancer à la main, par exemple une fois par semaine) - ouvre dans Chrome les recherches publiques de France Travail, Meteojob et Choisir le service public pour Annest et Céline, compare avec leur base Supabase et liste les offres que l'outil a ratées. Argument facultatif - "annest" ou "celine" pour ne vérifier qu'une personne.
---

# Vérifier qu'on ne rate pas d'offres

But : mesurer ce que la collecte automatique rate, et pourquoi. On ne lit **que des pages de
recherche publiques**, sans compte, à faible volume, comme une personne qui consulte le site.

## Règles (à respecter strictement)

- Sites autorisés : **France Travail** (`candidat.francetravail.fr/offres/recherche`), **Meteojob**
  (`www.meteojob.com/jobs?...`), **Choisir le service public** (Céline seulement). Leur robots.txt
  autorise ces pages.
- Sites interdits : **Indeed** (conditions d'utilisation, protection anti-robots), **HelloWork**
  (robots.txt interdit sa page de recherche), **APEC** (protection anti-robots), **LinkedIn**.
- Un CAPTCHA, une page « vérification » ou un blocage : **s'arrêter sur ce site**, le dire, passer
  au suivant. Ne jamais tenter de le contourner.
- Refuser les cookies non essentiels. Ne se connecter à aucun compte, ne remplir aucun formulaire de
  candidature, ne cliquer sur aucun bouton « Postuler ».
- Au plus 2 pages de résultats par recherche ; on ouvre une annonce seulement pour lever un doute
  (ville, entreprise).
- Bases en lecture seule via les MCP `supabase-annest`, `supabase-celine` et `supabase-lila`. Ne lire de
  `fr_source_settings.config` que la partie `filters` (le reste contient des clés d'API : ne jamais
  le sélectionner ni l'afficher).

## Étapes, pour chaque personne

1. **Critères** (MCP de la personne) :
   ```sql
   select linkedin_search_queries, linkedin_location from app_settings order by updated_at desc limit 1;
   select config->'filters' as filtres, config->'companies' as entreprises_exclues from fr_source_settings;
   ```
   On en tire : les intitulés recherchés, la ville centre (`center_town`), le rayon (`max_km`), et les
   mots exclus (`excluded_title_words`). Repères : Annest = développeuse Java/back-end, Toulouse, sans
   ESN (liste `entreprises_exclues`) ; Céline = secrétaire
   comptable / assistante administrative, Segré-en-Anjou Bleu, 25 km ; Lila = stage créatif (concept art,
   illustration, graphisme, animation, édition) de mai à mi-septembre 2027, Rennes / Laval 40 km ou télétravail.

2. **Recherches publiques** (Claude in Chrome, nouvel onglet, refermé à la fin) : 2 ou 3 intitulés
   principaux par personne, triés par date, offres des 7 derniers jours si le site le permet.
   - France Travail : **jamais le formulaire de recherche** (son robots.txt interdit les adresses
     contenant `motsCles=`). Utiliser les pages « métier + département » de son plan du site
     (`/rechercheoffre/sitemap/croisements-metiers-departements.xml`), autorisées :
     Céline : `https://candidat.francetravail.fr/offres/emploi/secretaire/maine-et-loire/s12m19d49`,
     `…/comptable/maine-et-loire/s12m1d49`, et les mêmes pour `mayenne/…d53` et
     `loire-atlantique/…d44` ; Annest : `…/developpeur-web/haute-garonne/s28m7d31` (`s29m2d31` n'existe plus, 404).
     Ne garder ensuite que les villes dans le rayon. Les offres France Travail arrivent aussi par
     l'alerte e-mail de Céline (lue par la collecte, source « France Travail »).
   - Meteojob : `https://www.meteojob.com/jobs?what=<intitulé>&where=<ville>`.
   - Choisir le service public (Céline) : mots-clés « secrétaire », « assistant administratif »,
     « comptable » autour de Segré (mairies, communautés de communes).
   Relever pour chaque offre : titre, entreprise, ville, date, lien.

3. **Écarter ce que l'outil écarterait de toute façon** : titre contenant un mot exclu, entreprise
   exclue (ESN pour Annest), hors rayon (sauf télétravail complet), offre de plus de 7 jours,
   bénévolat, formation payante.

4. **Comparer avec la base** : pour chaque offre restante, chercher dans `jobs` la même entreprise
   et un titre proche (insensible aux accents, à la casse, à « H/F ») :
   ```sql
   select job_id, provider, company, job_title, location, is_interested, fr_hidden_reason, scraped_at
   from jobs where company ilike '%<mot principal de l''entreprise>%' order by scraped_at desc limit 10;
   ```
   Classer chaque offre : **trouvée et visible**, **trouvée mais masquée** (noter `fr_hidden_reason`,
   c'est peut-être une erreur de filtre), ou **absente**.

5. **Rapport** (en français simple, pour un non-informaticien), par personne :
   - taux de couverture : « X offres pertinentes sur Y déjà dans l'outil » ;
   - la liste des offres absentes (titre, entreprise, ville, lien) et, pour chacune, la cause probable
     (aucune alerte ne couvre cet intitulé, ville hors zone d'une alerte, source non lue, offre
     publiée seulement sur France Travail…) et la correction proposée (nouvelle alerte, mot-clé à
     ajouter, filtre trop strict) ;
   - les offres masquées à tort, s'il y en a.

6. **Proposer**, sans le faire d'office : ajouter les offres absentes intéressantes. Si l'utilisateur
   accepte, les ajouter une par une depuis la page d'ajout d'offre du site de la personne (`/jobs/new`)
   (connecté à son site dans le navigateur), avec le lien, le titre, l'entreprise, la ville et le texte
   de l'annonce. Ne jamais modifier les alertes ou réglages sans accord.

7. Noter la date et le taux de couverture dans `memory/progress_latest.md` (une ligne), pour suivre
   l'évolution d'une semaine à l'autre.

8. **Enchaîner sur la pertinence** : une fois ce rapport fait, lancer le skill `verifier-pertinence`
   (même personne si un argument a été donné) et présenter un seul rapport en deux parties
   (« Offres manquantes » puis « Offres affichées ») avec **une seule liste de corrections** à valider.
   Rien n'est corrigé sans accord, comme dans chacun des deux skills.
