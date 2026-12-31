import type { StudioStore, StudioToolTrace } from './studio-store.ts';

/**
 * Safe recursive-descent arithmetic evaluator (no eval / new Function).
 * Supports +, -, *, /, %, ^, parentheses, unary +/-, and common math helpers.
 */
export function evaluateSafeMath(raw: string): number {
  const expr = raw
    .replace(/\bpi\b/gi, String(Math.PI))
    .replace(/\be\b/g, String(Math.E))
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/\s+/g, '');

  if (!expr || expr.length > 200 || !/^[0-9+\-*/%^().,a-zA-Z]+$/.test(expr)) {
    throw new Error('Invalid math expression.');
  }

  let pos = 0;

  function peek(): string {
    return expr[pos] ?? '';
  }

  function parseExpression(): number {
    let left = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = expr[pos++];
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number {
    let left = parsePower();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = expr[pos++];
      const right = parsePower();
      if ((op === '/' || op === '%') && right === 0) throw new Error('Division by zero.');
      if (op === '*') left *= right;
      else if (op === '/') left /= right;
      else left %= right;
    }
    return left;
  }

  function parsePower(): number {
    let base = parseUnary();
    if (peek() === '^') {
      pos += 1;
      const exp = parsePower();
      base = Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary(): number {
    if (peek() === '+') {
      pos += 1;
      return parseUnary();
    }
    if (peek() === '-') {
      pos += 1;
      return -parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    if (peek() === '(') {
      pos += 1;
      const val = parseExpression();
      if (peek() !== ')') throw new Error('Unmatched parenthesis.');
      pos += 1;
      return val;
    }

    const fnMatch = /^[a-zA-Z]+/.exec(expr.slice(pos));
    if (fnMatch) {
      const fn = fnMatch[0].toLowerCase();
      pos += fn.length;
      if (peek() !== '(') throw new Error(`Unknown identifier: ${fn}`);
      pos += 1;
      const arg = parseExpression();
      if (peek() !== ')') throw new Error(`Missing closing parenthesis for ${fn}`);
      pos += 1;
      switch (fn) {
        case 'sqrt':
          if (arg < 0) throw new Error('Square root of negative number.');
          return Math.sqrt(arg);
        case 'abs':
          return Math.abs(arg);
        case 'round':
          return Math.round(arg);
        case 'floor':
          return Math.floor(arg);
        case 'ceil':
          return Math.ceil(arg);
        case 'sin':
          return Math.sin(arg);
        case 'cos':
          return Math.cos(arg);
        case 'tan':
          return Math.tan(arg);
        case 'log':
          if (arg <= 0) throw new Error('Log input must be positive.');
          return Math.log10(arg);
        case 'ln':
          if (arg <= 0) throw new Error('Ln input must be positive.');
          return Math.log(arg);
        default:
          throw new Error(`Unsupported function: ${fn}`);
      }
    }

    const numMatch = /^(?:\d+\.?\d*|\.\d+)/.exec(expr.slice(pos));
    if (!numMatch) throw new Error(`Unexpected token near "${expr.slice(pos, pos + 8)}"`);
    pos += numMatch[0].length;
    return Number(numMatch[0]);
  }

  const result = parseExpression();
  if (pos !== expr.length || !Number.isFinite(result)) {
    throw new Error('Malformed math expression.');
  }
  return result;
}

export const OPENJARVIS_FUNCTION_TOOLS = [
  {
    type: 'function' as const,
    name: 'calculator',
    description:
      'Evaluate exact arithmetic or scientific math expressions safely (supports +, -, *, /, %, ^, sqrt, abs, round, floor, ceil, sin, cos, tan, log, ln, pi, e).',
    parameters: {
      type: 'object',
      properties: {
        expression: {
          type: 'string',
          description: 'Math expression to evaluate, e.g. "(1250 * 1.18) / 12" or "sqrt(144)".',
        },
      },
      required: ['expression'],
    },
  },
  {
    type: 'function' as const,
    name: 'get_current_datetime',
    description: 'Get the current server date, day of week, ISO timestamp, and timezone.',
    parameters: {
      type: 'object',
      properties: {
        timezone: {
          type: 'string',
          description: 'Optional IANA timezone such as "Asia/Kolkata" or "UTC".',
        },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'save_memory',
    description:
      'Persist an important fact, user preference, project detail, or goal into long-term memory so future chats remember it.',
    parameters: {
      type: 'object',
      properties: {
        content: {
          type: 'string',
          description: 'Short, clear statement to remember (under 400 characters).',
        },
        category: {
          type: 'string',
          enum: ['preference', 'fact', 'project', 'goal'],
          description: 'Category of memory.',
        },
      },
      required: ['content'],
    },
  },
  {
    type: 'function' as const,
    name: 'search_memories',
    description: 'Search long-term saved memories for relevant user preferences, facts, or goals.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Keyword or phrase to search in memories. Leave empty to list recent memories.',
        },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'save_note',
    description: 'Save a structured note, research summary, action plan, or checklist into the personal knowledge base.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short descriptive note title.' },
        content: { type: 'string', description: 'Markdown body of the note.' },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional short tags.',
        },
      },
      required: ['title', 'content'],
    },
  },
  {
    type: 'function' as const,
    name: 'search_notes',
    description: 'Search saved notes in the personal knowledge base.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Keyword to search in notes. Leave empty to list recent notes.',
        },
      },
    },
  },
];

export function executeOpenJarvisTool(
  store: StudioStore,
  name: string,
  rawArgs: unknown,
): { resultJson: string; trace: StudioToolTrace } {
  const started = Date.now();
  const args =
    rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)
      ? (rawArgs as Record<string, unknown>)
      : {};

  try {
    let output: unknown;
    let preview = '';

    switch (name) {
      case 'calculator': {
        const expr = String(args.expression ?? '').trim();
        const value = evaluateSafeMath(expr);
        output = { expression: expr, result: value };
        preview = `${expr} = ${value}`;
        break;
      }
      case 'get_current_datetime': {
        const now = new Date();
        const tz = typeof args.timezone === 'string' && args.timezone.trim() ? args.timezone.trim() : 'Asia/Kolkata';
        let formatted = now.toISOString();
        try {
          formatted = new Intl.DateTimeFormat('en-IN', {
            dateStyle: 'full',
            timeStyle: 'long',
            timeZone: tz,
          }).format(now);
        } catch {
          formatted = now.toUTCString();
        }
        output = { iso: now.toISOString(), timezone: tz, formatted };
        preview = formatted;
        break;
      }
      case 'save_memory': {
        const content = String(args.content ?? '').trim();
        if (!content) throw new Error('Memory content cannot be empty.');
        const categoryRaw = String(args.category ?? 'fact');
        const category = ['preference', 'fact', 'project', 'goal'].includes(categoryRaw)
          ? (categoryRaw as 'preference' | 'fact' | 'project' | 'goal')
          : 'fact';
        const saved = store.addMemory({ content, category, source: 'agent' });
        output = { saved: true, id: saved.id, category: saved.category, content: saved.content };
        preview = `Saved (${category}): ${saved.content.slice(0, 70)}`;
        break;
      }
      case 'search_memories': {
        const q = String(args.query ?? '');
        const items = store.listMemories(q).slice(0, 15);
        output = {
          count: items.length,
          memories: items.map((m) => ({ category: m.category, content: m.content })),
        };
        preview = `${items.length} memory match${items.length === 1 ? '' : 'es'}`;
        break;
      }
      case 'save_note': {
        const title = String(args.title ?? '').trim() || 'Untitled Note';
        const content = String(args.content ?? '').trim();
        if (!content) throw new Error('Note content cannot be empty.');
        const tags = Array.isArray(args.tags) ? args.tags.map((t) => String(t)) : [];
        const saved = store.addNote({ title, content, tags });
        output = { saved: true, id: saved.id, title: saved.title };
        preview = `Saved note: ${saved.title}`;
        break;
      }
      case 'search_notes': {
        const q = String(args.query ?? '');
        const items = store.listNotes(q).slice(0, 10);
        output = {
          count: items.length,
          notes: items.map((n) => ({
            title: n.title,
            content: n.content.slice(0, 600),
            tags: n.tags,
          })),
        };
        preview = `${items.length} note${items.length === 1 ? '' : 's'} found`;
        break;
      }
      default:
        throw new Error(`Unknown tool: ${name}`);
    }

    return {
      resultJson: JSON.stringify(output),
      trace: {
        name,
        args,
        result_preview: preview,
        duration_ms: Date.now() - started,
        ok: true,
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Tool execution failed.';
    return {
      resultJson: JSON.stringify({ error: message }),
      trace: {
        name,
        args,
        result_preview: message,
        duration_ms: Date.now() - started,
        ok: false,
      },
    };
  }
}
