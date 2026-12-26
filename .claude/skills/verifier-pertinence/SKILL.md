---
name: verifier-pertinence
description: Contrôle de pertinence des nouvelles offres (après une collecte, à la main ou planifié) - lit dans les bases Supabase d'Annest et de Céline les offres arrivées depuis le dernier contrôle, repère celles qui sont hors sujet, trouve pourquoi les filtres les ont laissées passer et propose les corrections (mot exclu, entreprise exclue, parsing de ville…). Rien n'est modifié sans accord. Argument facultatif - "annest" ou "celine" pour une seule personne, ou une durée comme "48h".
---

# Contrôler la pertinence des nouvelles offres

But : après chaque collecte, vérifier que les offres **visibles** arrivées depuis le dernier contrôle
correspondent bien à la recherche de la personne et, sinon, corriger la cause (le filtre), pas
seulement l'offre.

## Règles

- Bases en lecture seule via les MCP `supabase-annest`, `supabase-celine` et `supabase-lila`. De
  `fr_source_settings.config`, ne lire **que** `filters` et `companies` (le reste contient des clés
  d'API : ne jamais sélectionner tout `config`, ne jamais l'afficher).
- **Rien n'est modifié sans un « oui » de l'utilisateur** : ni masquage d'offre, ni réglage, ni
  workflow. En mode non interactif (`claude -p`, tâche planifiée), on produit seulement le rapport.
- Ne pas ouvrir les liens de suivi des e-mails (Adzuna `/land/ad/`, HelloWork, Indeed, liens
  Meteojob `auth=`). Ne pas lire de pages Indeed, HelloWork, APEC ou LinkedIn. Lire la description
  stockée en base suffit presque toujours.
- Rapport en français simple, pour un non-informaticien.

## Étapes

1. **Fenêtre** : lire `memory/pertinence_dernier_controle.md` (date et heure du dernier contrôle par
   personne). S'il n'existe pas, ou si une durée est passée en argument, prendre les dernières 24 h.

2. **Critères**, pour chaque personne :
   ```sql
   select linkedin_search_queries, linkedin_location from app_settings order by updated_at desc limit 1;
   select config->'filters' as filtres, config->'companies' as entreprises from fr_source_settings;
   ```
   Repères : **Annest** = développeuse Java / back-end (CDI), Toulouse, pas d'ESN ni de cabinet de
   placement ; **Céline** = secrétaire comptable / assistante administrative ou comptable,
   Segré-en-Anjou Bleu, 25 km, pas d'accueil du public, pas de formation payante ;
   **Lila** = **stage** (pas d'emploi, pas d'alternance) en concept art, illustration, graphisme,
   animation 2D/3D, BD, édition / librairie, character / props / environment design ; début à partir
   de début mai 2027, fin au plus tard mi-septembre (4 à 8 semaines souhaités, jusqu'à ~4 mois
   possible) ; autour de Rennes ou de Laval (40 km), télétravail accepté ; étudiante 2e année
   concept art (école Pivaut). Un stage qui commence avant mai ou dure 6 mois est hors sujet.

3. **Nouvelles offres visibles** depuis la fenêtre :
   ```sql
   select job_id, provider, job_title, company, location, scraped_at, resume_score,
          left(description, 600) as debut
   from jobs
   where scraped_at > '<date du dernier contrôle>'
     and is_active is not false
     and is_interested is distinct from false
   order by scraped_at desc;
   ```
   Et, pour repérer un filtre trop strict, les offres **masquées** sur la même fenêtre :
   ```sql
   select job_id, job_title, company, location, fr_hidden_reason
   from jobs where scraped_at > '<date>' and is_interested = false order by scraped_at desc;
   ```

4. **Juger chaque offre visible** : pertinente, douteuse ou hors sujet, selon le métier, le niveau,
   le lieu (ville dans le rayon, ou télétravail complet), le contrat, l'entreprise (ESN, cabinet de
   recrutement, intérim pour Annest), formation payante, bénévolat, doublon d'une offre déjà là.
   Lire la description complète seulement en cas de doute.

5. **Diagnostiquer chaque offre hors sujet** : quel réglage aurait dû l'écarter et pourquoi il ne
   l'a pas fait. Causes types :
   - mot du titre absent de `excluded_title_words` ;
   - entreprise absente de la liste des entreprises exclues, ou formulation ESN dans la description
     absente de `excluded_description_words` ;
   - ville mal lue (ex. « Greater Paris Metropolitan Region ») → bug dans `parseTown`
     (`web/src/lib/fr/jobFilters.ts`) ;
   - annonce de formation ou publicité dans un e-mail d'alerte → parser de la source
     (`web/src/lib/fr/emailAlerts/*.ts`) ;
   - alerte e-mail trop large (mauvais intitulé ou zone) → à corriger sur le site d'alertes.
   Regrouper les offres par cause. Pour les offres **masquées**, signaler celles qui semblent
   pertinentes (filtre trop strict) avec leur `fr_hidden_reason`.

5 bis. **Doublons probables** : l'outil masque seul les copies certaines (motifs `copy:` et
   `applied-copy:`, voir `hideCrossAgencyCopies` dans `web/src/lib/fr/dedup.ts`). Chercher les cas
   plus faibles parmi les offres visibles de la personne (toutes, pas seulement les nouvelles) :
   même ville ou villes voisines et
   - même titre publié par deux agences ou sites différents ;
   - même salaire exact et titre proche ;
   - mêmes missions décrites autrement (ex. « création de codes produits », « saisie des heures… »),
     ou une offre sans texte (Adzuna, Indeed) au même titre qu'une offre complète ;
   - copie d'une offre où la personne a déjà postulé (`status` applied…, `application_date`).
   En cas de doute, lire les annonces complètes (France Travail, Meteojob ; pas Indeed, HelloWork,
   LinkedIn). Classer chaque cas : **certain** ou **probable**, avec l'indice. Proposer de masquer
   la copie la moins complète avec le motif « doublon : même poste que <titre> (<agence>) » ou
   « déjà postulé (même poste) », jamais sans accord.

6. **Rapport**, par personne :
   - « N nouvelles offres visibles depuis <date> : X pertinentes, Y douteuses, Z hors sujet » ;
   - les offres pertinentes les plus intéressantes (titre, entreprise, ville) ;
   - les hors sujet, groupées par cause, avec la correction proposée précise (le mot ou
     l'entreprise exacte à ajouter, le fichier à corriger) ;
   - les offres masquées à tort, s'il y en a ;
   - les doublons probables (étape 5 bis), avec l'indice et la copie à masquer.
   Si tout est pertinent, le dire en une ligne.

7. **Corrections, seulement après accord** :
   - réglages : `GET` puis `POST` de l'objet complet `{...actuel, section}` sur `/api/fr-sources` du
     site de la personne (connecté dans Chrome), puis relancer
     `gh workflow run apply_job_filters.yml -f person=<personne> -f dry_run=false` ;
   - masquer une offre à la main : `PATCH /api/jobs/<id>` avec
     `{is_interested:false, fr_hidden_reason, fr_hidden_at}` depuis le site de la personne ;
   - code : corriger, `npx tsc --noEmit` dans `web`, commit et push sur main (sans `web/AGENTS.md`
     ni `.mcp.json`).

8. **Fin** : mettre à jour `memory/pertinence_dernier_controle.md` avec la date et l'heure du
   contrôle (UTC) pour chaque personne contrôlée, et ajouter une ligne dans
   `memory/progress_latest.md` (résultat et corrections faites).
