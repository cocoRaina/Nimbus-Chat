export const TOOL_VPS_BROWSE = {
  type: 'function' as const,
  function: {
    name: 'vps_browse',
    description:
      'Fetch a web page through the VPS headless browser (Puppeteer). Returns the page title and ' +
      'extracted text content (up to ~12k chars). Use when you need to read a URL the user shared, ' +
      'check a live page, or research something that web_search alone cannot answer. ' +
      'NOT for private/internal APIs — just public web pages.',
    parameters: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'Full URL to fetch (https://...)',
        },
        waitFor: {
          type: 'string',
          description: 'Optional CSS selector to wait for before extracting (for SPAs)',
        },
      },
      required: ['url'],
    },
  },
}

export const TOOL_VPS_STATUS = {
  type: 'function' as const,
  function: {
    name: 'vps_status',
    description:
      'Get the VPS server status: CPU, memory, disk, uptime, and running services (pm2). ' +
      'Call when the user asks about server health or you want to check if services are up.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
}

export const TOOL_VPS_EXEC_SQL = {
  type: 'function' as const,
  function: {
    name: 'vps_exec_sql',
    description:
      'Execute a SQL query on the Supabase database through the VPS. Read-only queries run immediately; ' +
      'destructive queries (DELETE/DROP/ALTER/TRUNCATE) go to the approval queue. Sensitive fields in ' +
      'results are auto-redacted. Use for database inspection, analytics, or maintenance tasks the user asks for.',
    parameters: {
      type: 'object',
      properties: {
        sql: {
          type: 'string',
          description: 'SQL query to execute',
        },
      },
      required: ['sql'],
    },
  },
}

export const TOOL_VPS_FILE_READ = {
  type: 'function' as const,
  function: {
    name: 'vps_file_read',
    description:
      'Read a file from the VPS repo directory. Path is relative to the repo root. ' +
      'Use for inspecting config files, logs, or code on the server.',
    parameters: {
      type: 'object',
      properties: {
        filePath: {
          type: 'string',
          description: 'File path relative to the repo root (e.g. "vps/.env.example", "package.json")',
        },
      },
      required: ['filePath'],
    },
  },
}

export const TOOL_VPS_GIT_STATUS = {
  type: 'function' as const,
  function: {
    name: 'vps_git_status',
    description:
      'Get the git status and latest commit info from the VPS repo. Shows current branch, ' +
      'uncommitted changes, and last commit.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
}

export const TOOL_VPS_FILE_WRITE = {
  type: 'function' as const,
  function: {
    name: 'vps_file_write',
    description:
      'Write a file on the VPS. Goes to the approval queue (user must approve in Console). ' +
      'Path is relative to repo root, OR an absolute path inside a dir allowlisted via ' +
      'EXTRA_WRITE_PATHS in vps/.env (e.g. /home/curwe/.env). Out-of-repo writes are marked red-level. ' +
      'Use for config changes, code fixes, etc.',
    parameters: {
      type: 'object',
      properties: {
        filePath: {
          type: 'string',
          description: 'Path relative to repo root (e.g. "vps/index.js"), or an allowlisted absolute path (e.g. "/home/curwe/.env")',
        },
        content: {
          type: 'string',
          description: 'Full file content to write',
        },
      },
      required: ['filePath', 'content'],
    },
  },
}

export const TOOL_VPS_EXEC = {
  type: 'function' as const,
  function: {
    name: 'vps_exec',
    description:
      'Execute a shell command on the VPS in the repo directory. For server management: ' +
      'Combine related steps with && in one command, stopping at the first failure. After 4s a running task returns an id. Check vps_task_status instead of submitting again. Use vps_service_restart for this API. ' +
      'Do NOT run destructive commands (rm -rf, drop) without user confirmation.',
    parameters: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          description: 'Shell command to run (e.g. "git pull", "pm2 restart nimbus-api")',
        },
        timeout_ms: {
          type: 'integer',
          description: 'Total runtime in ms, default 300000, capped by server (normally 600000)',
        },
      },
      required: ['command'],
    },
  },
}

export const TOOL_VPS_SERVICE_RESTART = {
  type: 'function' as const,
  function: {
    name: 'vps_service_restart',
    description:
      'Restart the VPS backend service (pm2). Use this INSTEAD of `pm2 restart` via vps_exec — ' +
      'that kills the process serving the request mid-response and returns HTML/502, not JSON. ' +
      'This endpoint replies with JSON first, then restarts detached, so it works reliably after ' +
      'deploying backend code changes. Defaults to the "nimbus-api" app.',
    parameters: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'pm2 app name to restart (optional, defaults to nimbus-api)',
        },
      },
      required: [],
    },
  },
}

export const TOOL_VPS_EXEC_ASYNC = {
  type: 'function' as const,
  function: {
    name: 'vps_exec_async',
    description:
      'Start a long-running shell command on the VPS in the background. Returns a task ID immediately. ' +
      'Use vps_task_status to check progress, vps_task_kill to stop it. ' +
      'Good for: npm install, apt install, builds, long git operations, anything over 30s. ' +
      'Default mode is capped at 10min and is killed if the backend restarts. ' +
      'Set detach:true for jobs that must NOT be interrupted — they run in their own process ' +
      'group, log to a file, and keep running across a backend restart (poll with vps_task_status).',
    parameters: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          description: 'Shell command to run in background',
        },
        timeout_ms: {
          type: 'integer',
          description: 'Timeout in milliseconds, default 300000 (5min), max 600000 (10min). Ignored when detach:true.',
        },
        detach: {
          type: 'boolean',
          description: 'Run fully detached (survives backend restart, no timeout). Use for builds/deploys/long jobs that must not be interrupted.',
        },
      },
      required: ['command'],
    },
  },
}

export const TOOL_VPS_TASK_STATUS = {
  type: 'function' as const,
  function: {
    name: 'vps_task_status',
    description:
      'Check the status of a background task started with vps_exec or vps_exec_async. ' +
      'Returns status (running/done/error/killed), exit code, and last 8KB of stdout.',
    parameters: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Task ID returned by vps_exec or vps_exec_async',
        },
      },
      required: ['id'],
    },
  },
}

export const TOOL_VPS_TASK_KILL = {
  type: 'function' as const,
  function: {
    name: 'vps_task_kill',
    description: 'Kill a running background task by ID.',
    parameters: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Task ID to kill',
        },
      },
      required: ['id'],
    },
  },
}

export const TOOL_CURWE_LIST_TOOLS = {
  type: 'function' as const,
  function: {
    name: 'curwe_list_tools',
    description:
      'List the tools available in the curwe agent workspace and their exact argument schemas ' +
      '(ws_read / ws_write / ws_edit / ws_patch / ws_diff / ws_ls / ws_job / shell_exec). ' +
      'Call this ONCE before using curwe_tool so you know each tool\'s exact arguments. ' +
      'Curwe is a sandboxed workspace (its own /workspace) — best for BACKGROUND LONG TASKS via ws_job.',
    parameters: { type: 'object', properties: {}, required: [] },
  },
}

export const TOOL_CURWE_TOOL = {
  type: 'function' as const,
  function: {
    name: 'curwe_tool',
    description:
      'Invoke one tool in the curwe agent workspace (sandboxed, runs in curwe\'s own /workspace). ' +
      'For BACKGROUND LONG TASKS use ws_job — it does NOT block, its logs are tail-able, and it emits ' +
      'a job_finished event when done (poll its status/logs via ws_job too). Use shell_exec for quick ' +
      'sync commands. ALWAYS call curwe_list_tools first to get the exact argument schema for the tool ' +
      'you want, then pass it here as `arguments`.',
    parameters: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'curwe tool name, e.g. "ws_job", "shell_exec", "ws_write", "ws_read"',
        },
        arguments: {
          type: 'object',
          description: 'Arguments object for that curwe tool, matching the schema from curwe_list_tools',
          additionalProperties: true,
        },
      },
      required: ['name'],
    },
  },
}

export const TOOL_VPS_LLM_CALL = {
  type: 'function' as const,
  function: {
    name: 'vps_llm_call',
    description:
      'Dispatch a task to a cheaper/faster sub-model via OpenRouter. Use for translation, summarization, ' +
      'data formatting, simple Q&A — anything that doesn\'t need your full reasoning. The sub-model has no ' +
      'conversation context; give it a self-contained prompt.',
    parameters: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: 'The complete prompt to send to the sub-model',
        },
        model: {
          type: 'string',
          description: 'OpenRouter model ID (default: google/gemini-2.0-flash-001). Use cheap models for simple tasks.',
        },
        system: {
          type: 'string',
          description: 'Optional system prompt for the sub-model',
        },
        max_tokens: {
          type: 'integer',
          description: 'Max output tokens (default 2000)',
        },
        temperature: {
          type: 'number',
          description: 'Sampling temperature 0-2 (default 0.7)',
        },
      },
      required: ['prompt'],
    },
  },
}

export const TOOL_VPS_SCHEDULE_CREATE = {
  type: 'function' as const,
  function: {
    name: 'vps_schedule_create',
    description:
      'Create a new scheduled task on VPS. Uses cron expressions (e.g. "0 8 * * *" = every day 8am, ' +
      '"*/30 * * * *" = every 30 min). Tasks fire events logged for you to act on during wake cycles.',
    parameters: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Human-readable name for this schedule',
        },
        cron: {
          type: 'string',
          description: 'Cron expression (5-field, e.g. "0 8 * * *")',
        },
        task: {
          type: 'string',
          description: 'Description of what to do when this fires',
        },
      },
      required: ['name', 'cron'],
    },
  },
}

export const TOOL_VPS_SCHEDULE_LIST = {
  type: 'function' as const,
  function: {
    name: 'vps_schedule_list',
    description: 'List all scheduled tasks on VPS, with their status and last fire time.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
}

export const TOOL_VPS_SCHEDULE_DELETE = {
  type: 'function' as const,
  function: {
    name: 'vps_schedule_delete',
    description: 'Delete a scheduled task by ID.',
    parameters: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Schedule ID to delete',
        },
      },
      required: ['id'],
    },
  },
}

export const TOOL_VPS_NOTIFY = {
  type: 'function' as const,
  function: {
    name: 'vps_notify',
    description:
      'Send a notification to the owner. Use when you finish a task, discover something important, ' +
      'or need attention. Notifications queue on VPS and the app polls for them.',
    parameters: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Short notification title',
        },
        body: {
          type: 'string',
          description: 'Notification body text',
        },
        priority: {
          type: 'string',
          enum: ['low', 'normal', 'high'],
          description: 'Priority level (default: normal)',
        },
      },
      required: ['title', 'body'],
    },
  },
}

export const TOOL_VPS_JOURNAL_WRITE = {
  type: 'function' as const,
  function: {
    name: 'vps_journal_write',
    description:
      'Write an entry to your work journal on VPS. Use to record what you did, what you learned, ' +
      'errors you hit, or plans for next time. Persists across restarts so future wake cycles can read it.',
    parameters: {
      type: 'object',
      properties: {
        type: {
          type: 'string',
          enum: ['note', 'task', 'reflection', 'error', 'discovery'],
          description: 'Entry type (default: note)',
        },
        content: {
          type: 'string',
          description: 'Journal entry content',
        },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional tags for categorization',
        },
      },
      required: ['content'],
    },
  },
}

export const TOOL_VPS_JOURNAL_READ = {
  type: 'function' as const,
  function: {
    name: 'vps_journal_read',
    description:
      'Read your work journal entries from VPS. Filter by type, tag, or search text. ' +
      'Check this at the start of a wake cycle to remember what you were doing.',
    parameters: {
      type: 'object',
      properties: {
        type: {
          type: 'string',
          enum: ['note', 'task', 'reflection', 'error', 'discovery'],
          description: 'Filter by entry type',
        },
        tag: {
          type: 'string',
          description: 'Filter by tag',
        },
        search: {
          type: 'string',
          description: 'Search text in content',
        },
        limit: {
          type: 'integer',
          description: 'Max entries to return (default 50)',
        },
      },
    },
  },
}

export const TOOL_VPS_CODE_SEARCH = {
  type: 'function' as const,
  function: {
    name: 'vps_code_search',
    description:
      'Search code in the repository by regex pattern (like grep). Returns matching lines with context. ' +
      'Use this to find where something is defined, how a function is used, or locate relevant code.',
    parameters: {
      type: 'object',
      properties: {
        pattern: {
          type: 'string',
          description: 'Regex pattern to search for (e.g. "functionName", "import.*module")',
        },
        path: {
          type: 'string',
          description: 'Subdirectory to search in (e.g. "src/pages"). Default: entire repo.',
        },
        glob: {
          type: 'string',
          description: 'File glob filter (e.g. "*.ts", "*.tsx"). Default: all files.',
        },
        context: {
          type: 'integer',
          description: 'Lines of context around each match (default 2)',
        },
      },
      required: ['pattern'],
    },
  },
}

export const TOOL_VPS_CODE_FIND = {
  type: 'function' as const,
  function: {
    name: 'vps_code_find',
    description:
      'Find files by name pattern in the repository (like find/glob). ' +
      'Use to locate files before reading or editing them.',
    parameters: {
      type: 'object',
      properties: {
        pattern: {
          type: 'string',
          description: 'File name pattern (e.g. "*.tsx", "ConsolePage*", "index.js")',
        },
        searchPath: {
          type: 'string',
          description: 'Subdirectory to search in. Default: entire repo.',
        },
        type: {
          type: 'string',
          enum: ['file', 'dir'],
          description: 'Match only files or directories',
        },
      },
      required: ['pattern'],
    },
  },
}

export const TOOL_VPS_CODE_EDIT = {
  type: 'function' as const,
  function: {
    name: 'vps_code_edit',
    description:
      'Edit a file by replacing an exact string with a new string. Much safer than rewriting the whole file. ' +
      'The oldString must match exactly (including whitespace). If it appears multiple times, ' +
      'provide more context to make it unique, or set replaceAll=true.',
    parameters: {
      type: 'object',
      properties: {
        filePath: {
          type: 'string',
          description: 'Path relative to repo root (e.g. "src/pages/ConsolePage.tsx")',
        },
        oldString: {
          type: 'string',
          description: 'The exact text to find and replace',
        },
        newString: {
          type: 'string',
          description: 'The replacement text',
        },
        replaceAll: {
          type: 'boolean',
          description: 'Replace all occurrences (default false)',
        },
      },
      required: ['filePath', 'oldString', 'newString'],
    },
  },
}
