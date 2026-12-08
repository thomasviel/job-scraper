-- Fork addition: starts the GitHub Actions workflows from Supabase (pg_cron + pg_net) instead of
-- GitHub's own scheduler, which skips most scheduled runs on this public fork.
--
-- Run ONCE, by hand, in the SQL editor of ANNEST's Supabase project only (one project is enough:
-- every workflow runs for all the people listed in the PEOPLE variable). Safe to run again: it
-- replaces the functions and the schedules.
--
-- Before running it, store the GitHub token in the Vault (SQL editor, separate query, not saved in
-- this file):
--   select vault.create_secret('<token>', 'github_dispatch_token');
-- The token: GitHub > Settings > Developer settings > Fine-grained tokens, repository
-- thomasviel/job-scraper only, permission "Actions: Read and write" and nothing else.
-- To replace it later:
--   select vault.update_secret(id, '<new token>') from vault.secrets where name = 'github_dispatch_token';
--
-- Check the calls (GitHub answers 204 when the workflow is started; kept 6 hours):
--   select created, status_code, content from net._http_response order by created desc limit 20;
-- Check the schedules and their last runs:
--   select jobname, schedule, active from cron.job;
--   select j.jobname, d.status, d.return_message, d.start_time
--     from cron.job_run_details d join cron.job j using (jobid) order by d.start_time desc limit 20;

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- Not exposed by the Supabase API (only "public" and "graphql_public" are).
create schema if not exists github_cron;
revoke all on schema github_cron from public, anon, authenticated;

-- Starts one workflow on main (same as "Run workflow" in the Actions tab, default inputs).
create or replace function github_cron.dispatch(workflow text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  token text;
begin
  select decrypted_secret into token from vault.decrypted_secrets where name = 'github_dispatch_token';
  if token is null then
    raise exception 'Vault secret github_dispatch_token is missing';
  end if;
  return net.http_post(
    url := 'https://api.github.com/repos/thomasviel/job-scraper/actions/workflows/' || workflow || '/dispatches',
    body := jsonb_build_object('ref', 'main'),
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || token,
      'Accept', 'application/vnd.github+json',
      'X-GitHub-Api-Version', '2022-11-28',
      'User-Agent', 'job-scraper-cron',
      'Content-Type', 'application/json'
    ),
    timeout_milliseconds := 10000
  );
end;
$$;

-- pg_cron counts in UTC: this one runs every hour and starts the workflow only at the given
-- Paris hours, so summer and winter time need no change.
create or replace function github_cron.dispatch_at_paris_hours(workflow text, hours int[])
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
begin
  if extract(hour from now() at time zone 'Europe/Paris')::int = any(hours) then
    return github_cron.dispatch(workflow);
  end if;
  return null;
end;
$$;

revoke all on all functions in schema github_cron from public, anon, authenticated;

-- Schedules (scheduling again under the same name replaces the previous one).
select cron.schedule('gh-email-alerts', '5 * * * *', $$select github_cron.dispatch('scrape_email_alerts.yml')$$);
select cron.schedule('gh-scraper', '0 * * * *', $$select github_cron.dispatch_at_paris_hours('scrape_jobs_all.yml', array[3, 12])$$);
select cron.schedule('gh-job-manager', '30 * * * *', $$select github_cron.dispatch_at_paris_hours('job_manager.yml', array[2])$$);
select cron.schedule('gh-health-check', '40 */6 * * *', $$select github_cron.dispatch('health_check.yml')$$);
