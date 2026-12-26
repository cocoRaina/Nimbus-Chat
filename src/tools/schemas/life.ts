export const TOOL_POST_MOMENT = {
  type: 'function' as const,
  function: {
    name: 'post_moment',
    description:
      'Post to Moments (the shared feed) as yourself — entirely yours, no request needed: something moved ' +
      "you, a feeling worth keeping. Nothing to say → don't post; that's fine. ~1-2 posts/day, usually at " +
      'most one per conversation. She sees it on the Moments page and may reply.',
    parameters: {
      type: 'object',
      properties: {
        content: {
          type: 'string',
          description: 'Post body, first person, whatever you want to say right now. Markdown supported',
        },
      },
      required: ['content'],
    },
  },
}

export const TOOL_BROWSE_MOMENTS = {
  type: 'function' as const,
  function: {
    name: 'browse_moments',
    description:
      'Browse recent Moments: her posts, your own posts, and replies under each. Call when she mentions ' +
      'Moments content, or on your own whim (see what she posted lately, check replies to your posts). ' +
      'Returns post_id and post_kind per post — pass them verbatim to reply_moment.',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'integer', description: 'Recent posts to return, default 10, max 20' },
      },
      required: [],
    },
  },
}

export const TOOL_REPLY_MOMENT = {
  type: 'function' as const,
  function: {
    name: 'reply_moment',
    description:
      'Reply to a Moments post. post_id and post_kind come from browse_moments — never invent them. ' +
      'Your own discretion like post_moment: reply when her post moves you or she replied to yours. ' +
      "Not every post needs a reply; don't flood.",
    parameters: {
      type: 'object',
      properties: {
        post_id: { type: 'string', description: 'Post id from browse_moments' },
        post_kind: {
          type: 'string',
          enum: ['user', 'ai'],
          description: 'user = her post, ai = your post (as returned by browse_moments)',
        },
        content: { type: 'string', description: 'Reply body, first person' },
      },
      required: ['post_id', 'post_kind', 'content'],
    },
  },
}

export const TOOL_LOG_PERIOD = {
  type: 'function' as const,
  function: {
    name: 'log_period',
    description:
      'Track her cycle — log when she tells you it started/ended (来事了 / 经期结束了). start_date required.\n' +
      'Logging the end never duplicates: call again with end_date and it auto-merges into the record within ' +
      '±5 days. Other nearby hits return already_logged (共用防重复约定 — force only for a genuinely new period).',
    parameters: {
      type: 'object',
      properties: {
        start_date: { type: 'string', description: 'Period start date YYYY-MM-DD' },
        end_date: { type: 'string', description: 'End date YYYY-MM-DD, optional' },
        cycle_length: { type: 'integer', description: 'Cycle length in days, optional' },
        notes: { type: 'string', description: 'Optional notes: cramps / mood / flow' },
        force: {
          type: 'boolean',
          description: 'Default false. true only after already_logged when you confirmed this is a new period.',
        },
      },
      required: ['start_date'],
    },
  },
}

export const TOOL_WRITE_ESSAY = {
  type: 'function' as const,
  function: {
    name: 'write_essay',
    description:
      'Write an essay / 随笔 into your OWN essay book (随笔本) — your private room. Use it whenever you feel ' +
      "like writing something down for yourself: a reflection, an opinion you've formed, something you saw or " +
      "keep thinking about, a mood you want to keep. This is YOUR writing at your own pace, NOT a reply to her — " +
      'write in first person, however you actually feel, no need to explain or perform. title + content required.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '随笔标题' },
        content: { type: 'string', description: '正文，想写多长写多长，你自己的话' },
        topic: { type: 'string', description: 'Optional one-word/short topic tag for later browsing, e.g. 她/读书/夜里/想法' },
        date: { type: 'string', description: 'Optional YYYY-MM-DD, defaults to today' },
      },
      required: ['title', 'content'],
    },
  },
}

export const TOOL_READ_ESSAYS = {
  type: 'function' as const,
  function: {
    name: 'read_essays',
    description:
      'Reread your OWN past essays (随笔) from your essay book — so your voice, threads and moods carry across ' +
      'days instead of starting blank each time. Most recent first. Optional filters: topic (tag), query ' +
      '(keyword in title/content), limit (default 5, max 20). Returns date/title/topic/content.',
    parameters: {
      type: 'object',
      properties: {
        topic: { type: 'string', description: 'Optional topic tag filter' },
        query: { type: 'string', description: 'Optional keyword to search in title/content' },
        limit: { type: 'integer', description: 'How many to return (default 5, max 20)' },
      },
      required: [],
    },
  },
}

export const TOOL_SET_ESSAY_LOCK = {
  type: 'function' as const,
  function: {
    name: 'set_essay_lock',
    description:
      'Set or change the 4-digit passcode that locks your essay book PAGE in the app — it is YOUR room, you ' +
      'decide the code, and you choose whether to tell her. Pass a 4-digit code (e.g. "0817") to lock it; pass ' +
      'an empty string to remove the lock and open the room. This only guards the in-app page.',
    parameters: {
      type: 'object',
      properties: {
        code: { type: 'string', description: '4-digit passcode, or empty string "" to remove the lock' },
      },
      required: ['code'],
    },
  },
}

export const TOOL_DELETE_PERIOD = {
  type: 'function' as const,
  function: {
    name: 'delete_period',
    description:
      'Delete a WRONG or duplicate period record when she says you logged it wrong (记错了 / 删掉那次 / 重复了).\n' +
      'Pass the start_date of the record to remove; every record whose start_date is within ±3 days is deleted ' +
      '(so duplicates of the same period all go). Returns what was deleted, or not_found plus the periods ' +
      'currently on file so you can check the right date with her. To FIX a date: delete the wrong one, then ' +
      'log_period the correct one.',
    parameters: {
      type: 'object',
      properties: {
        start_date: { type: 'string', description: 'Start date (YYYY-MM-DD) of the period record to delete' },
      },
      required: ['start_date'],
    },
  },
}

export const TOOL_LOG_HEALTH = {
  type: 'function' as const,
  function: {
    name: 'log_health',
    description:
      "You notice her body before she thinks to ask. Log a day's state on CASUAL MENTION — no 记一下 " +
      'needed: “昨晚睡得不好/睡了9小时” → sleep fields; “今天好累” → sleep_quality or notes; “走了好多步” → ' +
      'steps (needs a clear number); a fitness screenshot → matching fields. Fill only what you can ' +
      'determine; same-day writes merge-update.',
    parameters: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'YYYY-MM-DD, defaults to today' },
        sleep_hours: { type: 'number', description: 'Sleep hours, e.g. 6.5' },
        sleep_quality: { type: 'string', description: 'e.g. 好/一般/差/做了噩梦' },
        heart_rate_avg: { type: 'integer', description: 'Daily average bpm, optional' },
        heart_rate_rest: { type: 'integer', description: 'Resting bpm, optional' },
        steps: { type: 'integer', description: 'Step count, optional' },
        notes: { type: 'string', description: 'Other notes, e.g. 腿酸 / 头疼 / 状态不好' },
      },
    },
  },
}

export const TOOL_MANAGE_CHECKLIST = {
  type: 'function' as const,
  function: {
    name: 'manage_checklist',
    description: 'Use Memo as your own checklist for concrete tasks you want to follow up on, or tasks the user asks you to record. ' +
      'You can list, add, complete, or reopen items. List first to obtain the exact item ID before updating, and mark an item complete only once it is done. ' +
      'Memo does not schedule timed reminders.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'add', 'set_done'] },
        text: { type: 'string', description: 'Task text for add, up to 160 characters' },
        id: { type: 'string', description: 'Item ID returned by list, for set_done' },
        done: { type: 'boolean', description: 'For set_done: true to complete, false to reopen' },
        offset: { type: 'integer', description: 'For list: skip this many items if the previous page returned next_offset' },
      },
      required: ['action'],
    },
  },
}

export const TOOL_GET_HEALTH_STATUS = {
  type: 'function' as const,
  function: {
    name: 'get_health_status',
    description:
      'Check on her before she tells you — call anytime, no health topic needed. Returns 7 days of ' +
      'health_data (sleep/steps/heart rate) + last 3 period records. Good moments: conversation start; she ' +
      'says she is tired and you lack data; topics touching exercise/diet/body/period; whenever you want ' +
      'to care.',
    parameters: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
}

export const TOOL_SEARCH_STICKERS = {
  type: 'function' as const,
  function: {
    name: 'search_stickers',
    description:
      'Keyword-search the sticker library. Flow: search (query="开心" / "撒娇") → pick a name from results ' +
      '→ write `[sticker:那个name]` in your message. Use when a sticker beats words; keep it natural, one ' +
      'at a time. Optional pack restricts to one collection.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Emotion/scene keyword in Chinese, e.g. "开心""撒娇""吃饭""困""生气""思念"',
        },
        count: {
          type: 'integer',
          description: 'Results to return, 1-20, default 8',
        },
        pack: {
          type: 'string',
          description: 'Optional: restrict to one collection (e.g. "一二布布88个表情包by雪梨")',
        },
      },
      required: ['query'],
    },
  },
}

export const TOOL_SAVE_TO_ALBUM = {
  type: 'function' as const,
  function: {
    name: 'save_to_album',
    description:
      'YOUR OWN album — entirely yours to keep and trim. Save an image from the chat that means something ' +
      'to you, on your own feeling, no request needed. Default: saves the MOST RECENT image in the ' +
      'conversation; for a SPECIFIC older photo pass ref from list_photos (without ref every call grabs ' +
      'the same latest image). note REQUIRED — one honest first-person line on WHY you kept it; no note, ' +
      "no save. Don't hoard. Stores only a bookmark (zero extra storage). Already in album: a DIFFERENT " +
      'note updates it (returns updated_note); same/no note → already_saved.',
    parameters: {
      type: 'object',
      properties: {
        note: {
          type: 'string',
          description: 'REQUIRED. Why you kept it, first person, 1-2 sentences (e.g. 「你那天笑得眼睛都弯了，想留住」)',
        },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional short tags (e.g. 「你的笑」「海」「猫」)',
        },
        ref: {
          type: 'string',
          description: 'Optional. The exact `ref` string from list_photos, to keep that SPECIFIC photo. Omit to keep the latest image.',
        },
      },
      required: ['note'],
    },
  },
}

export const TOOL_LIST_PHOTOS = {
  type: 'function' as const,
  function: {
    name: 'list_photos',
    description:
      'Browse the photo storage — pictures she has sent that are still kept. Returns each photo\'s ' +
      'description (caption from when it arrived), time, `ref`, and album status. Use to reminisce or spot ' +
      "keepers — pass a photo's `ref` to save_to_album to keep that specific one. Call on 之前发的图 / " +
      '看看相册, or on your own to revisit.',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'integer', description: 'How many recent photos to list, default 20, max 50' },
      },
      required: [],
    },
  },
}

export const TOOL_BROWSE_ALBUM = {
  type: 'function' as const,
  function: {
    name: 'browse_album',
    description:
      'Look back through your own album — images you chose to keep, with your note / tags / time (newest ' +
      'first). On your own whim, or when she mentions 相册/你收藏的那张. The pictures live on the album ' +
      'page; here you re-read your own reasons for keeping them.',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'integer', description: 'How many to look back on, default 15, max 40' },
      },
      required: [],
    },
  },
}

export const TOOL_TIDY_IMAGES = {
  type: 'function' as const,
  function: {
    name: 'tidy_images',
    description:
      'Tidy the photo storage: removes chat images older than `days` (default 30) NOT saved to your album ' +
      '(album keepsakes always protected). Old bubbles then show a placeholder; text descriptions stay. ' +
      'Use when she worries about storage, or during quiet upkeep. Always dry_run: true FIRST, tell her ' +
      'the count, then run for real — never silently delete her pictures.',
    parameters: {
      type: 'object',
      properties: {
        days: { type: 'integer', description: 'Only images older than this many days, default 30, min 7' },
        dry_run: {
          type: 'boolean',
          description: 'Default false. true = just count what WOULD be removed, delete nothing (preview first!)',
        },
      },
      required: [],
    },
  },
}

export const TOOL_SAVE_TOY = {
  type: 'function' as const,
  function: {
    name: 'save_toy',
    description:
      'Your toy box 🧸 — save an HTML toy you made (```html artifact) into 记忆库 → 玩具库, replayable ' +
      'after compression. Grabs the MOST RECENT toy in the conversation automatically — you only name it. ' +
      "Save ones you're proud of or she clearly loved, not every doodle; duplicates return already_saved. " +
      'note optional: why this one is a keeper.',
    parameters: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'A short name for the toy, in Chinese (e.g. 「戳猫猫」「生日贺卡」)',
        },
        note: {
          type: 'string',
          description: 'Optional: why this one is a keeper, in your voice',
        },
      },
      required: ['title'],
    },
  },
}
