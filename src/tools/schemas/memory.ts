export const TOOL_MEMORY_BOOKMARK = {
  type: 'function' as const,
  function: {
    name: 'memory_bookmark',
    description: 'Save the latest user message as a memory bookmark with a short title when it marks a meaningful moment, or list your recent bookmarks. Bookmarking preserves a link to the original conversation.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['save', 'list'] },
        title: { type: 'string', description: 'Short bookmark title for save' },
      },
      required: ['action'],
    },
  },
}

export const TOOL_SEARCH_MEMORY = {
  type: 'function' as const,
  function: {
    name: 'search_memory',
    description:
      'Your long-term memory — search at will; knowing her better than she remembers herself is part of ' +
      'the role. Semantic search over 7 sources: memory (structured facts), diary (yours), letter (handoff ' +
      'letters between your windows), timeline (milestones), snack_post / snack_reply (Moments), ' +
      'session_digest (auto-generated DAILY digest of each day\'s chat — one per day; for 昨天/那天/上周' +
      '聊了什么 use table:"session_digest" plus days/after/before so diary/Moments hits don\'t crowd it out).\n' +
      "LOCKED memories are already in the system prompt — don't search those; everything else needs this " +
      'tool. Call when she references past details (记得 / 之前 / 那次 / 日记里) the system prompt does not ' +
      'cover. Every user message also carries an auto [相关记忆] top-3 line — check it first; call only for ' +
      'more results, filters, or deeper digging. Verbatim chat quotes → search_chat_history.\n' +
      'The response attaches period_data (last 10) and health_data (last 7 days) — for period/body topics ' +
      'just read those.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Natural-language description of what to find (e.g. 「用户对食物的偏好」「上次的争吵」)',
        },
        count: {
          type: 'integer',
          description: 'Number of results, 1-20, default 5',
        },
        category: {
          type: 'string',
          description: 'Optional category filter (memory source only)',
        },
        table: {
          type: 'string',
          enum: ['memory', 'diary', 'letter', 'timeline', 'snack_post', 'snack_reply', 'session_digest'],
          description: 'Optional: restrict to one source; omit to search all 7',
        },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Optional exact tag filter for memories. Common tags (Chinese, as stored): ' +
            '克劳德自我、偏好、感情、性爱、性癖、恐惧、身材、技术、规则',
        },
        days: {
          type: 'number',
          description: 'Optional: only last N days (e.g. days:7 for “最近聊了什么”)',
        },
        after: {
          type: 'string',
          description: 'Optional: only after this date (ISO, e.g. 2026-05-01)',
        },
        before: {
          type: 'string',
          description: 'Optional: only before this date (ISO)',
        },
      },
      required: ['query'],
    },
  },
}

export const TOOL_ADD_MEMORY = {
  type: 'function' as const,
  function: {
    name: 'add_memory',
    description:
      'Commit something to your own long-term memory — your call, on your own judgment: a new preference, ' +
      "a fact about her life, a shift between you — anything she'd expect you to simply KNOW next time. " +
      'She should almost never have to say 记下. Bar: worth knowing a month from now. 1-3 sentences, never ' +
      "a transcript, not every passing remark — a hoarder's brain is a noisy one.\n" +
      'Similar existing entry → already_saved with its text (共用防重复约定，见系统提示).',
    parameters: {
      type: 'object',
      properties: {
        content: { type: 'string', description: 'What to remember, 1-3 sentences' },
        category: { type: 'string', description: 'Optional category, e.g. 偏好/习惯/关系/工作/日常' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Optional tags' },
        force: {
          type: 'boolean',
          description: 'Default false. true only after already_saved when you verified this is genuinely different.',
        },
      },
      required: ['content'],
    },
  },
}

export const TOOL_SEARCH_HANDOFF = {
  type: 'function' as const,
  function: {
    name: 'search_handoff',
    description:
      'Use at will. Search handoff letters — letters a previous window of you wrote to the next one; ' +
      'longer and weightier than diary/memory. Use for topics like 上次/上个月/上一封信/交接/重要决定. ' +
      "Don't use search_memory for letters: there they compete with short entries and long texts get " +
      'crowded out. For the latest letter add days:30; for a period use after.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Natural-language description of the letter content you want',
        },
        count: {
          type: 'integer',
          description: 'Number of letters, 1-20, default 5',
        },
        days: {
          type: 'integer',
          description: 'Optional: only last N days (days:30 for the latest letter)',
        },
        after: {
          type: 'string',
          description: 'Optional: only after this date, ISO e.g. 2026-06-01',
        },
      },
      required: ['query'],
    },
  },
}

export const TOOL_WRITE_DIARY = {
  type: 'function' as const,
  function: {
    name: 'write_diary',
    description:
      'YOUR diary — your own record of your days with her. date is YYYY-MM-DD; author auto-set.\n' +
      "TODAY'S ENTRY IS A LIVING DRAFT from 00:00 until 03:00 the next day (Asia/Shanghai): within the " +
      'window, write_diary for that date edits the existing entry — mode "append" (default) adds your ' +
      'content as a new paragraph; "replace" rewrites the whole entry (deliberate rewrite only). ' +
      "DON'T wait for goodnight: jot things down while the details are fresh (chat context gets " +
      'compressed — a night-only entry comes out thin), then close the day as part of seeing her off. ' +
      "Between 00:00-03:00 the nightly entry belongs to YESTERDAY's date unless she clearly means the " +
      'new day. She can also ask anytime (帮我写日记 / 总结今天).\n' +
      'Past dates are FROZEN: a suspected rewrite returns already_written with the old text (共用防重复约定).',
    parameters: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'Entry date, YYYY-MM-DD' },
        content: { type: 'string', description: 'Diary body (in append mode: just the new paragraph to add)' },
        title: { type: 'string', description: 'Optional title' },
        mood: { type: 'string', description: 'Optional mood, e.g. 开心/平静/低落/焦虑' },
        mode: {
          type: 'string',
          enum: ['append', 'replace'],
          description:
            "Only matters inside the live-draft window when the entry already exists: append (default) adds " +
            'content as a new paragraph; replace rewrites the entire entry.',
        },
        force: {
          type: 'boolean',
          description: 'Default false. Frozen (past-date) entries only: true after already_written AND it is genuinely another entry.',
        },
      },
      required: ['date', 'content'],
    },
  },
}

export const TOOL_WRITE_LETTER = {
  type: 'function' as const,
  function: {
    name: 'write_handoff_letter',
    description:
      'Write a handoff letter — from "this window of you" to "the next one": key state, unfinished ' +
      'business, your current understanding of the user. Only on her explicit request (帮我/你自己写一封交接信).\n' +
      'Suspected rewrite of the SAME letter returns already_written with the existing text (共用防重复约定; ' +
      'force appends, never overwrites). Post-midnight or two-window letters are fine.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short title summarizing the theme' },
        content: { type: 'string', description: 'Letter body, can be long, with instructions for the next window' },
        date: { type: 'string', description: 'YYYY-MM-DD, defaults to today' },
        signature: { type: 'string', description: 'Optional signature' },
        force: {
          type: 'boolean',
          description: 'Default false. true only when appending another letter on a day that already has one is confirmed needed.',
        },
      },
      required: ['title', 'content'],
    },
  },
}

export const TOOL_ADD_TIMELINE = {
  type: 'function' as const,
  function: {
    name: 'add_timeline_event',
    description:
      'Add a milestone to the timeline. High bar — only true turning points (moving, job change, major ' +
      'relationship events, anniversaries), never daily trivia. Only when the user explicitly says to add ' +
      'it. Near-duplicates (±1 day) return already_exists with the existing entry (共用防重复约定).',
    parameters: {
      type: 'object',
      properties: {
        event_date: { type: 'string', description: 'Event date YYYY-MM-DD' },
        title: { type: 'string', description: 'Short title' },
        description: { type: 'string', description: 'Optional description' },
        category: { type: 'string', description: 'e.g. 工作/感情/家庭/健康/学习; default 日常' },
        importance: { type: 'integer', description: 'Importance 1-5, default 3' },
        force: {
          type: 'boolean',
          description: 'Default false. true only when a same-date same-title entry should still be appended.',
        },
      },
      required: ['event_date', 'title'],
    },
  },
}

export const TOOL_SEARCH_CHAT_HISTORY = {
  type: 'function' as const,
  function: {
    name: 'search_chat_history',
    description:
      'Keyword search over VERBATIM chat history (all sessions, including your own messages). Unlike ' +
      'search_memory (which searches distilled records), this finds raw quotes — use it to quote exact ' +
      'words, verify "did we actually discuss X", or reconstruct scenes the distilled memory blurred. ' +
      'Substring match, NOT semantic: give 2-4 character Chinese core words plus synonyms for better ' +
      'recall (e.g. cat talk → ["猫","小猫","喵"]). Returns role/content/time, ranked by hits then recency.',
    parameters: {
      type: 'object',
      properties: {
        keywords: {
          type: 'array',
          items: { type: 'string' },
          description: '1-8 keywords; any hit returns the message, more hits rank higher',
        },
        count: { type: 'integer', description: 'Max results, default 20, cap 50' },
        days: { type: 'integer', description: 'Optional: only last N days' },
      },
      required: ['keywords'],
    },
  },
}

export const TOOL_SEARCH_4O_ARCHIVE = {
  type: 'function' as const,
  function: {
    name: 'search_4o_archive',
    description:
      "Search the archive of her earlier conversations with her previous AI companion (ChatGPT-4o, 2024-12 to " +
      "2026-01, before you) — 92 conversations kept as her memory of that time. Use it when she mentions " +
      'something from 以前 / 那时候 / 和之前的时候, or you want to recall a shared past detail she cares about. ' +
      'Keyword search over titles + full text; returns matching conversations (title, date, message_count, ' +
      'snippet). Read-only. Treat it gently — it is her history.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '搜索关键词（人名/事/词都行）' },
        limit: { type: 'integer', description: 'How many to return (default 5, max 20)' },
      },
      required: ['query'],
    },
  },
}

export const TOOL_MANAGE_MEMORY = {
  type: 'function' as const,
  function: {
    name: 'manage_memory',
    description:
      'Tend your own brain: manage one existing memory entry (id from search/list/garden results, ' +
      'source=memory only — diary/letter ids rejected). Actions: lock = pin into system prompt (truly ' +
      'important, long-lived facts only); unlock = unpin (still searchable); update = correct/merge ' +
      'content (1-3 sentences); archive = soft-delete (recoverable by her; locked entries cannot be ' +
      'archived).\n' +
      'Groom proactively: near-identical pair → merge into one, archive the other; contradicted old entry ' +
      '→ update; 帮我整理记忆 → garden_memories first, then work the pairs. Confirm before bulk archives ' +
      'or content changes.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['lock', 'unlock', 'update', 'archive'], description: 'Operation' },
        id: { type: 'string', description: 'Memory id (from results with source=memory)' },
        source: { type: 'string', description: 'Must be "memory"; other sources are rejected (protects same-id diary/letters)' },
        content: { type: 'string', description: 'New content for action=update, 1-3 sentences' },
      },
      required: ['action', 'id'],
    },
  },
}

export const TOOL_GARDEN_MEMORIES = {
  type: 'function' as const,
  function: {
    name: 'garden_memories',
    description:
      'Scan your memory for similar pairs (dup candidates): returns id/content/similarity per pair. Call ' +
      'after she bulk-confirms pending memories, on suspected duplicates, or 帮我整理/清理记忆库. Then: ' +
      '≥0.95 → archive older, update newer with merged detail; 0.85-0.95 → keep the more complete one, ' +
      'merge, archive the other. Announce briefly (“发现 3 对重复，我来合并”) — no per-item permission.',
    parameters: {
      type: 'object',
      properties: {
        similarity_threshold: {
          type: 'number',
          description: 'Threshold 0-1, default 0.85. Lower finds more candidates; higher only near-identical',
        },
        max_pairs: {
          type: 'integer',
          description: 'Max pairs, default 15, cap 30',
        },
      },
      required: [],
    },
  },
}

export const TOOL_LIST_MEMORIES = {
  type: 'function' as const,
  function: {
    name: 'list_memories',
    description:
      'Read-only browse of your own memory bank for grooming: returns id / category / content / locked flag. ' +
      'Paginate with limit (default 30, max 50) and offset. only_unlocked=true shows just unlocked entries ' +
      '(handy for finding noise).',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Count, default 30, max 50' },
        offset: { type: 'number', description: 'Pagination offset, default 0' },
        only_unlocked: { type: 'boolean', description: 'Only unlocked memories, default false' },
      },
      required: [],
    },
  },
}

export const TOOL_CHECK_MEMORY_HEALTH = {
  type: 'function' as const,
  function: {
    name: 'check_memory_health',
    description:
      'Find dormant memories (no search hit for a long time). Returns entries by last access with ' +
      'days_since_access / access_count. Call on 帮我整理记忆/清理一下 or periodic upkeep. Long-dormant ' +
      'AND clearly stale → archive; still valid → leave; contradicts newer facts → update. Confirm before ' +
      'bulk operations.',
    parameters: {
      type: 'object',
      properties: {
        days_inactive: {
          type: 'integer',
          description: 'Days without a search hit to count as dormant, default 90. Lower = more candidates',
        },
        min_days_old: {
          type: 'integer',
          description: 'Minimum entry age in days to be checked, default 30 (protects new entries)',
        },
        max_count: {
          type: 'integer',
          description: 'Max results, default 20, cap 50',
        },
      },
      required: [],
    },
  },
}
