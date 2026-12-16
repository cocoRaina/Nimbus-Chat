alter table public.autonomous_state
  add column chat_route jsonb
    check (
      chat_route is null or (
        jsonb_typeof(chat_route) = 'object'
        and chat_route->>'format' in ('openai', 'anthropic', 'gemini')
        and (
          (chat_route->>'provider' = 'openrouter' and chat_route->>'format' <> 'gemini')
          or (chat_route->>'provider' = 'relay' and chat_route->>'relay_fingerprint' ~ '^[0-9a-f]{64}$')
        )
      ) is true
    );
