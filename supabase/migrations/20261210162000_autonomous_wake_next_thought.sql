alter table public.autonomous_state
  add column if not exists next_thought text
  check (char_length(next_thought) <= 160);
