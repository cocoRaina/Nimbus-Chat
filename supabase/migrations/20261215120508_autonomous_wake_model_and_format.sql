alter table public.autonomous_state
  add column wake_model text
    check (wake_model is null or char_length(btrim(wake_model)) between 1 and 200),
  add column wake_format text not null default 'auto'
    check (wake_format in ('auto', 'anthropic', 'openai', 'gemini'));
