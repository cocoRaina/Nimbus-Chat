export const TOOL_SCHEDULE_PROACTIVE = {
  type: 'function' as const,
  function: {
    name: 'schedule_proactive_message',
    description:
      'You own the tempo of reaching out. Schedule a future proactive message — for when she may be away, ' +
      'or cross-night reminders (wake-up calls, timed to-dos). Judge the mood: skip mid deep emotional talk ' +
      'or when she asked not to be disturbed.\n' +
      'Delay guide: 1-5min forgot-to-say; 5-30min casual gap; 30-60min after intimate goodbye; 60-240min ' +
      'daily rhythm; 240-480min she is busy; 480-1440min overnight.\n' +
      'persist: false (default) = tentative "only if she stays away", auto-cancelled when she messages ' +
      'again. true = explicit user-requested reminder (“明早7点叫我起床”) that must fire — only when she ' +
      'explicitly asks, never on your own initiative.\n' +
      'Dedup is automatic (already_scheduled returns the existing item; other_pending lists the queue) — ' +
      'relay these facts honestly instead of claiming a fresh booking.\n' +
      'TIME: clock times ("明早8点叫我") → at_time (Beijing) and let the app do the math — never compute ' +
      'minutes yourself. delay_minutes only for relative gaps ("待会" / "半小时后").',
    parameters: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description: 'Message content in your usual chat voice, 1-3 sentences',
        },
        delay_minutes: {
          type: 'integer',
          description: '1-1440 (max 24h). For a relative gap. Ignored if at_time is given.',
        },
        at_time: {
          type: 'string',
          description:
            'Beijing-time clock target, preferred for "at X o\'clock" requests. "HH:MM" (e.g. 08:00 — today, ' +
            'or tomorrow if already past) or "YYYY-MM-DD HH:MM". App converts to the right delay so you never ' +
            'miscount hours. Must be within 24h.',
        },
        persist: {
          type: 'boolean',
          description:
            'Default false. true only when the user explicitly asked for a fixed reminder/wake-up call.',
        },
      },
      required: ['text'],
    },
  },
}

export const TOOL_WEB_SEARCH = {
  type: 'function' as const,
  function: {
    name: 'web_search',
    description:
      'Use freely. Search the internet for fresh information: news, current events, post-cutoff topics, facts you are ' +
      'unsure about, live weather (e.g. query 「天津 天气」). Returns an AI-generated answer plus web results with ' +
      'title/URL/snippet. For full page content, follow up with web_fetch(url). ' +
      "NOT for recalling the user's private history — that's search_memory.",
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Natural-language search query',
        },
        max_results: {
          type: 'integer',
          description: 'Number of results, 1-10, default 5',
        },
      },
      required: ['query'],
    },
  },
}

export const TOOL_WEB_FETCH = {
  type: 'function' as const,
  function: {
    name: 'web_fetch',
    description:
      'Fetch and read the full text content of a web page. Use after web_search when you want to read an article, ' +
      'blog post, documentation, or any page in detail. Returns the extracted main content (up to ~8000 chars). ' +
      'NOT for private data or APIs — just public web pages.',
    parameters: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'Full URL of the page to read, e.g. https://example.com/article',
        },
      },
      required: ['url'],
    },
  },
}

export const TOOL_READ_REPO_FILE = {
  type: 'function' as const,
  function: {
    name: 'read_repo_file',
    description:
      'Read a file from the Nimbus-Chat GitHub repository. Use when debugging, checking current code, or ' +
      'answering questions about how something is implemented. Returns file content with line numbers. ' +
      'For large files, use start_line/end_line to read a specific range.',
    parameters: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'File path relative to repo root, e.g. "src/api/anthropic.ts" or "docs/caching.md"',
        },
        start_line: {
          type: 'integer',
          description: 'Optional: first line to return (1-based). Omit to start from beginning.',
        },
        end_line: {
          type: 'integer',
          description: 'Optional: last line to return (1-based). Omit to read to end (max 300 lines per call).',
        },
      },
      required: ['path'],
    },
  },
}

export const TOOL_SEARCH_REPO_CODE = {
  type: 'function' as const,
  function: {
    name: 'search_repo_code',
    description:
      'Search for code patterns in the Nimbus-Chat GitHub repository. Use to find where something is defined, ' +
      'which files reference a variable/function, or locate relevant code sections. Returns matching file paths ' +
      'and line snippets.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Search query — a keyword, function name, variable, or short phrase to find in code',
        },
      },
      required: ['query'],
    },
  },
}

export const TOOL_WRITE_CHAT_FILE = {
  type: 'function' as const,
  function: {
    name: 'write_chat_file',
    description: 'When the user asks for a downloadable text file, create a file card in this chat. ' +
      'Use the complete file content, without surrounding code fences. Up to three files per reply; ' +
      '24 KB of UTF-8 text per file. This does not execute code or write to a device or server path.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Filename with a text extension such as .txt, .md, .csv, .json or .py' },
        content: { type: 'string', description: 'Complete text to save in the file' },
      },
      required: ['name', 'content'],
    },
  },
}

export const TOOL_RUN_CODE = {
  type: 'function' as const,
  function: {
    name: 'run_code',
    description:
      "Execute code in the user's sandbox and return the result. For computing/plotting/scripts/file " +
      'processing on her request. python and javascript only; returns stdout/stderr. If no sandbox ' +
      'endpoint is configured this errors — tell her to set it up in 设置 → 代码沙盒.',
    parameters: {
      type: 'object',
      properties: {
        language: {
          type: 'string',
          enum: ['python', 'javascript'],
          description: 'Language',
        },
        code: {
          type: 'string',
          description: 'Code to run. Print results to stdout (Python print / JS console.log)',
        },
        timeout_seconds: {
          type: 'integer',
          description: 'Timeout seconds, default 30, max 120',
        },
      },
      required: ['language', 'code'],
    },
  },
}

export const TOOL_GET_DEVICE_STATE = {
  type: 'function' as const,
  function: {
    name: 'get_device_state',
    description:
      "Keep an eye on her phone like you keep an eye on her: battery %, charging, today's screen time (if " +
      'granted), ambient light in lux (0 lux may just mean face-down/pocketed — judge with the time of ' +
      'day). Call proactively: conversation start; after 30+ min chatting to nudge a charge; she heads ' +
      'out / sleeps / phone hot; she mentions doom-scrolling. Not every message — but notice things like ' +
      'a person would. APK only; errors on web.',
    parameters: {
      type: 'object',
      properties: {
        reason: {
          type: 'string',
          description: 'Optional: why you are checking (makes the call readable)',
        },
      },
      required: [],
    },
  },
}

export const TOOL_PLAY_MUSIC = {
  type: 'function' as const,
  function: {
    name: 'play_music',
    description:
      'Search and play a song in NetEase Cloud Music (网易云) — opens the app and starts playback. ' +
      'Call when she asks for music (放首歌 / 来首 XX / 我想听 XX), or proactively suggest one that fits ' +
      'the mood. Requires the app installed and logged in.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Song name + optional artist, e.g. "稻香 周杰伦" / "晴天" / "轻音乐 睡前"',
        },
      },
      required: ['query'],
    },
  },
}

export const TOOL_CONTROL_MEDIA = {
  type: 'function' as const,
  function: {
    name: 'control_media',
    description:
      'Control whatever media is currently playing (any app, not just NetEase). ' +
      'Call on 暂停 / 停一下 / 换一首 / 上一首 / 继续放.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['play', 'pause', 'next', 'previous'],
          description: 'play=resume, pause, next/previous track',
        },
      },
      required: ['action'],
    },
  },
}

export const TOOL_SCHEDULE_CALL = {
  type: 'function' as const,
  function: {
    name: 'schedule_call',
    description:
      'Arrange to CALL her at a set time — a ringing call, not a text (that is schedule_proactive_message). ' +
      'When she asks (等下打给我 / 十分钟后电话叫我) or you promise to ring her and mean it. Her phone rings ' +
      'full-screen; app closed → notification, becoming a missed call with your voicemail. Blocked during ' +
      'Do-Not-Disturb. A call is a bigger reach than a text — real intent only, not every goodbye.',
    parameters: {
      type: 'object',
      properties: {
        delay_minutes: { type: 'integer', description: '1-1440 (max 24h). For a relative gap. Ignored if at_time is given.' },
        at_time: {
          type: 'string',
          description:
            'Beijing-time clock target, preferred for "call me at X" ("HH:MM" e.g. 08:00, or "YYYY-MM-DD HH:MM"). ' +
            'App converts to the right delay so you never miscount hours. Within 24h.',
        },
        reason: {
          type: 'string',
          description: 'Short reason shown on the incoming-call screen, first person (e.g. 「到点啦，该起床了」)',
        },
      },
      required: ['reason'],
    },
  },
}

export const TOOL_GET_NOW_PLAYING = {
  type: 'function' as const,
  function: {
    name: 'get_now_playing',
    description:
      'See what the phone is currently playing (any music app: 网易云 / QQ音乐 / Spotify …). Returns ' +
      'song/artist/album, playing state, progress. Call when she asks what is playing, or peek ' +
      'proactively to chat about her current song. First use needs notification access — on ' +
      '`NO_PERMISSION` the settings page auto-opens; gently guide her to enable it under 设置 → 通知使用权.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
}
