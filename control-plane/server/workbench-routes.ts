import fs from 'node:fs';

import type { Express, Request, RequestHandler, Response } from 'express';

import type { AuthenticatedSessionContext } from '../../core/auth/index.ts';
import type { authorizeRbac } from '../../core/rbac/index.ts';
import type { WorkbenchOutcome, WorkbenchService } from '../workbench/index.ts';

type Permission = Parameters<typeof authorizeRbac>[0]['permission'];

interface AuthedRequest extends Request {
  tejauraSession?: AuthenticatedSessionContext;
  tejauraCorrelationId?: string;
}

export interface WorkbenchRouteDependencies {
  app: Express;
  requireOwnerAuth: (permission: Permission) => RequestHandler;
  workbench: WorkbenchService;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sendOutcome<T>(res: Response, outcome: WorkbenchOutcome<T>): void {
  if (outcome.ok) {
    res.json({ ok: true, data: outcome.data });
    return;
  }
  res.status(outcome.http_status).json({ ok: false, code: outcome.code, error: outcome.error });
}

const INSPECTOR_SCRIPT = `<script data-tejaura-inspector>(function(){
  var enabled=false;
  var outlined=null;
  function cssPath(el){
    if(!el||el.nodeType!==1) return '';
    if(el.id) return '#'+el.id;
    var parts=[];
    while(el&&el.nodeType===1&&parts.length<5){
      var part=el.tagName.toLowerCase();
      if(el.classList&&el.classList.length){part+='.'+Array.from(el.classList).slice(0,3).join('.');}
      var parent=el.parentElement;
      if(parent){var siblings=Array.from(parent.children).filter(function(c){return c.tagName===el.tagName;});if(siblings.length>1){part+=':nth-of-type('+(siblings.indexOf(el)+1)+')';}}
      parts.unshift(part);
      el=parent;
    }
    return parts.join(' > ');
  }
  function clearOutline(){if(outlined){outlined.style.outline='';outlined=null;}}
  window.addEventListener('message',function(event){
    var data=event.data||{};
    if(data.type==='tejaura:inspect'){
      enabled=!!data.enabled;
      document.documentElement.style.cursor=enabled?'crosshair':'';
      if(!enabled) clearOutline();
    }
  });
  document.addEventListener('mouseover',function(event){
    if(!enabled||!(event.target instanceof Element))return;
    clearOutline();
    outlined=event.target;
    outlined.style.outline='2px solid #8fb9ae';
  },true);
  document.addEventListener('mouseout',function(){if(enabled) clearOutline();},true);
  document.addEventListener('click',function(event){
    if(!enabled||!(event.target instanceof Element))return;
    event.preventDefault();
    event.stopPropagation();
    var el=event.target;
    var rect=el.getBoundingClientRect();
    parent.postMessage({type:'tejaura:selection',payload:{
      tag:el.tagName.toLowerCase(),
      element_id:el.id||'',
      classes:Array.from(el.classList),
      selector:cssPath(el),
      text:(el.textContent||'').trim().slice(0,200),
      rect:{x:rect.x,y:rect.y,width:rect.width,height:rect.height}
    }},'*');
  },true);
})();</script>`;

function injectInspector(html: string): string {
  if (html.includes('data-tejaura-inspector')) return html;
  if (html.includes('</body>')) return html.replace('</body>', `${INSPECTOR_SCRIPT}</body>`);
  return `${html}${INSPECTOR_SCRIPT}`;
}

export function registerWorkbenchRoutes(deps: WorkbenchRouteDependencies): void {
  const { app, requireOwnerAuth, workbench } = deps;

  const ownerId = (req: AuthedRequest): string => req.tejauraSession!.owner_id;
  const sessionId = (req: AuthedRequest): string => String(req.params.id ?? '').trim();

  app.get(
    '/api/v1/workbench/sessions',
    requireOwnerAuth('governance:read'),
    (req: AuthedRequest, res: Response) => {
      res.json({ ok: true, sessions: workbench.listSessions(ownerId(req)) });
    },
  );

  app.post(
    '/api/v1/workbench/projects',
    requireOwnerAuth('governance:write'),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body) || typeof req.body.name !== 'string') {
        res.status(400).json({ ok: false, code: 'INVALID_BODY', error: 'name is required.' });
        return;
      }
      sendOutcome(
        res,
        workbench.createProject({ owner_id: ownerId(req), name: req.body.name }),
      );
    },
  );

  app.post(
    '/api/v1/workbench/sessions',
    requireOwnerAuth('governance:write'),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ ok: false, code: 'INVALID_BODY', error: 'JSON body required.' });
        return;
      }
      sendOutcome(
        res,
        workbench.createSession({
          owner_id: ownerId(req),
          name: typeof req.body.name === 'string' ? req.body.name : '',
          root_path: typeof req.body.root_path === 'string' ? req.body.root_path : '',
          project_id: typeof req.body.project_id === 'string' ? req.body.project_id : null,
        }),
      );
    },
  );

  app.get(
    '/api/v1/workbench/sessions/:id',
    requireOwnerAuth('governance:read'),
    (req: AuthedRequest, res: Response) => {
      const session = workbench.getSession(sessionId(req), ownerId(req));
      if (!session) {
        res.status(404).json({ ok: false, code: 'SESSION_NOT_FOUND', error: 'Session not found.' });
        return;
      }
      res.json({ ok: true, session });
    },
  );

  for (const status of ['pause', 'resume', 'close'] as const) {
    app.post(
      `/api/v1/workbench/sessions/:id/${status}`,
      requireOwnerAuth('governance:write'),
      (req: AuthedRequest, res: Response) => {
        const next = status === 'pause' ? 'paused' : status === 'resume' ? 'active' : 'closed';
        sendOutcome(res, workbench.updateSessionStatus(sessionId(req), ownerId(req), next));
      },
    );
  }

  app.get(
    '/api/v1/workbench/sessions/:id/tree',
    requireOwnerAuth('governance:read'),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, workbench.listTree(sessionId(req), ownerId(req)));
    },
  );

  app.get(
    '/api/v1/workbench/sessions/:id/file',
    requireOwnerAuth('governance:read'),
    (req: AuthedRequest, res: Response) => {
      const relativePath = typeof req.query.path === 'string' ? req.query.path : '';
      sendOutcome(res, workbench.readFile(sessionId(req), ownerId(req), relativePath));
    },
  );

  app.put(
    '/api/v1/workbench/sessions/:id/file',
    requireOwnerAuth('governance:write'),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ ok: false, code: 'INVALID_BODY', error: 'JSON body required.' });
        return;
      }
      sendOutcome(
        res,
        workbench.writeFile({
          session_id: sessionId(req),
          owner_id: ownerId(req),
          path: typeof req.body.path === 'string' ? req.body.path : '',
          content: typeof req.body.content === 'string' ? req.body.content : '',
          expected_sha256:
            typeof req.body.expected_sha256 === 'string' ? req.body.expected_sha256 : null,
          reason: typeof req.body.reason === 'string' ? req.body.reason : 'owner edit',
        }),
      );
    },
  );

  app.post(
    '/api/v1/workbench/sessions/:id/edit',
    requireOwnerAuth('governance:write'),
    async (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ ok: false, code: 'INVALID_BODY', error: 'JSON body required.' });
        return;
      }
      const selection = isPlainObject(req.body.selection)
        ? {
            tag: typeof req.body.selection.tag === 'string' ? req.body.selection.tag : undefined,
            element_id:
              typeof req.body.selection.element_id === 'string'
                ? req.body.selection.element_id
                : undefined,
            classes: Array.isArray(req.body.selection.classes)
              ? req.body.selection.classes.filter(
                  (item): item is string => typeof item === 'string',
                )
              : undefined,
            text: typeof req.body.selection.text === 'string' ? req.body.selection.text : undefined,
          }
        : null;
      try {
        const outcome = await workbench.editFileWithModel({
          session_id: sessionId(req),
          owner_id: ownerId(req),
          path: typeof req.body.path === 'string' ? req.body.path : '',
          instruction: typeof req.body.instruction === 'string' ? req.body.instruction : '',
          selection,
        });
        sendOutcome(res, outcome);
      } catch (error) {
        res.status(502).json({
          ok: false,
          code: 'MODEL_EDIT_FAILED',
          error: error instanceof Error ? error.message : 'The model request failed.',
        });
      }
    },
  );

  app.get(
    '/api/v1/workbench/sessions/:id/snapshots',
    requireOwnerAuth('governance:read'),
    (req: AuthedRequest, res: Response) => {
      const relativePath = typeof req.query.path === 'string' ? req.query.path : undefined;
      sendOutcome(res, workbench.listSnapshots(sessionId(req), ownerId(req), relativePath));
    },
  );

  app.get(
    '/api/v1/workbench/sessions/:id/snapshots/:snapshotId/diff',
    requireOwnerAuth('governance:read'),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(
        res,
        workbench.diffSnapshot(
          sessionId(req),
          ownerId(req),
          String(req.params.snapshotId ?? '').trim(),
        ),
      );
    },
  );

  app.post(
    '/api/v1/workbench/sessions/:id/rollback',
    requireOwnerAuth('governance:write'),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body) || typeof req.body.snapshot_id !== 'string') {
        res.status(400).json({
          ok: false,
          code: 'INVALID_BODY',
          error: 'snapshot_id is required.',
        });
        return;
      }
      sendOutcome(
        res,
        workbench.rollback(sessionId(req), ownerId(req), req.body.snapshot_id),
      );
    },
  );

  app.post(
    '/api/v1/workbench/sessions/:id/commands',
    requireOwnerAuth('governance:write'),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body) || typeof req.body.command !== 'string') {
        res.status(400).json({
          ok: false,
          code: 'INVALID_BODY',
          error: 'command is required.',
        });
        return;
      }
      sendOutcome(
        res,
        workbench.runCommand(sessionId(req), ownerId(req), req.body.command, {
          timeout_ms:
            typeof req.body.timeout_ms === 'number' ? req.body.timeout_ms : undefined,
        }),
      );
    },
  );

  app.get(
    '/api/v1/workbench/sessions/:id/commands',
    requireOwnerAuth('governance:read'),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, workbench.listCommands(sessionId(req), ownerId(req)));
    },
  );

  app.get(
    '/api/v1/workbench/commands/:commandId',
    requireOwnerAuth('governance:read'),
    (req: AuthedRequest, res: Response) => {
      const record = workbench.getCommand(
        String(req.params.commandId ?? '').trim(),
        ownerId(req),
      );
      if (!record) {
        res.status(404).json({ ok: false, code: 'COMMAND_NOT_FOUND', error: 'Command not found.' });
        return;
      }
      res.json({ ok: true, command: record });
    },
  );

  app.post(
    '/api/v1/workbench/commands/:commandId/cancel',
    requireOwnerAuth('governance:write'),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(
        res,
        workbench.cancelCommand(String(req.params.commandId ?? '').trim(), ownerId(req)),
      );
    },
  );

  app.get(
    '/api/v1/workbench/sessions/:id/events',
    requireOwnerAuth('governance:read'),
    (req: AuthedRequest, res: Response) => {
      const id = sessionId(req);
      const owner = ownerId(req);
      if (!workbench.getSession(id, owner)) {
        res.status(404).json({ ok: false, code: 'SESSION_NOT_FOUND', error: 'Session not found.' });
        return;
      }
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();
      res.write(`event: ready\ndata: ${JSON.stringify({ session_id: id })}\n\n`);
      const unsubscribe = workbench.subscribe((event) => {
        if (event.session_id !== id) return;
        res.write(`event: ${event.event_type}\ndata: ${JSON.stringify(event)}\n\n`);
      });
      const heartbeat = setInterval(() => {
        res.write(': keep-alive\n\n');
      }, 15_000);
      req.on('close', () => {
        clearInterval(heartbeat);
        unsubscribe();
        res.end();
      });
    },
  );

  app.post(
    '/api/v1/workbench/sessions/:id/selection',
    requireOwnerAuth('governance:read'),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ ok: false, code: 'INVALID_BODY', error: 'JSON body required.' });
        return;
      }
      sendOutcome(
        res,
        workbench.locateSelection(sessionId(req), ownerId(req), {
          selector: typeof req.body.selector === 'string' ? req.body.selector : undefined,
          tag: typeof req.body.tag === 'string' ? req.body.tag : undefined,
          element_id:
            typeof req.body.element_id === 'string' ? req.body.element_id : undefined,
          classes: Array.isArray(req.body.classes)
            ? req.body.classes.filter((entry): entry is string => typeof entry === 'string')
            : undefined,
          text: typeof req.body.text === 'string' ? req.body.text : undefined,
        }),
      );
    },
  );

  app.post(
    '/api/v1/workbench/sessions/:id/patch',
    requireOwnerAuth('governance:write'),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body) || !Array.isArray(req.body.files)) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_BODY',
          error: 'files must be an array.',
        });
        return;
      }
      const files = req.body.files
        .filter(isPlainObject)
        .map((file) => ({
          path: typeof file.path === 'string' ? file.path : '',
          content: typeof file.content === 'string' ? file.content : '',
          expected_sha256:
            typeof file.expected_sha256 === 'string' ? file.expected_sha256 : null,
        }));
      sendOutcome(
        res,
        workbench.applyPatch({
          session_id: sessionId(req),
          owner_id: ownerId(req),
          files,
          reason:
            typeof req.body.reason === 'string' ? req.body.reason : 'owner patch',
        }),
      );
    },
  );

  app.post(
    '/api/v1/workbench/sessions/:id/context',
    requireOwnerAuth('governance:read'),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body) || typeof req.body.objective !== 'string') {
        res.status(400).json({
          ok: false,
          code: 'INVALID_BODY',
          error: 'objective is required.',
        });
        return;
      }
      const maxFiles = typeof req.body.max_files === 'number' ? req.body.max_files : undefined;
      const maxChars = typeof req.body.max_chars === 'number' ? req.body.max_chars : undefined;
      sendOutcome(
        res,
        workbench.buildContext(sessionId(req), ownerId(req), req.body.objective, {
          max_files: maxFiles,
          max_chars: maxChars,
        }),
      );
    },
  );

  app.get(
    '/api/v1/workbench/sessions/:id/preview/*',
    requireOwnerAuth('governance:read'),
    (req: AuthedRequest, res: Response) => {
      const requested = String((req.params as Record<string, unknown>)[0] ?? '');
      const resolved = workbench.resolvePreviewFile(sessionId(req), ownerId(req), requested);
      if (!resolved.ok) {
        res
          .status(resolved.http_status)
          .type('text/plain')
          .send(resolved.code === 'PREVIEW_FILE_NOT_FOUND' ? 'Not found' : resolved.error);
        return;
      }
      res.setHeader('Content-Type', resolved.data.content_type);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      // The sandbox directive forces an opaque origin so previewed project code
      // cannot read the owner control-plane session cookie.
      res.setHeader(
        'Content-Security-Policy',
        "sandbox allow-scripts allow-forms allow-modals allow-popups; frame-ancestors 'self'; default-src * data: blob: 'unsafe-inline' 'unsafe-eval'",
      );
      if (resolved.data.content_type.startsWith('text/html')) {
        try {
          if (fs.statSync(resolved.data.abs).size <= 2 * 1024 * 1024) {
            const html = fs.readFileSync(resolved.data.abs, 'utf8');
            res.send(injectInspector(html));
            return;
          }
        } catch {
          // Fall back to sendFile; the preview must not fail because injection did.
        }
      }
      res.sendFile(resolved.data.abs);
    },
  );
}
