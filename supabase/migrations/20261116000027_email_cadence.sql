-- Final pre-launch check / migration 27: the send-emails ping runs every 30 seconds instead of every
-- minute. Each call sends for about 12 seconds at EMAIL_MAX_PER_SECOND (API, default 4), so a drop's
-- order emails go out at up to ~96 a minute instead of 25. The route's own limit (30 calls a minute)
-- is unchanged. cron.schedule with an existing job name replaces its schedule.
select cron.schedule('send-emails', '30 seconds', $$select private.ping_send_emails()$$);
