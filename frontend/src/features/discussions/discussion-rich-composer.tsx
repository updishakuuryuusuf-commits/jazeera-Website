'use client';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Icons } from '@/components/icons';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { IconBlockquote, IconList, IconMoodSmile, IconStrikethrough } from '@tabler/icons-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const DEFAULT_MAX = 4000;
const WARN_LENGTH = 3500;

const EMOJI_GRID = [
  '👍',
  '❤️',
  '😂',
  '🎉',
  '🔥',
  '😊',
  '🙏',
  '👀',
  '✨',
  '💯',
  '🧠',
  '🚀',
  '✅',
  '❌',
  '⭐',
  '📝',
  '🤔',
  '👋',
  '💬',
  '🙌',
  '🫡',
  '💪',
  '🎯',
  '✍️'
];

const SLASH_ITEMS: { label: string; insert: string; hint?: string }[] = [
  { label: '/qa', insert: '/qa ', hint: 'Post as question' },
  { label: '/shrug', insert: '¯\\_(ツ)_/¯ ', hint: 'ASCII shrug' },
  { label: '/poll', insert: '/poll ', hint: 'Poll (placeholder)' },
  { label: '/remind', insert: '/remind ', hint: 'Reminder (placeholder)' },
  { label: '/code', insert: "```\n\n```\n", hint: 'Code fence' }
];

export type DiscussionMentionMember = {
  userId: number;
  role: string;
  user: { full_name: string; email?: string; number?: string | null };
};

function plainFromEditor(el: HTMLElement): string {
  return el.innerText.replace(/\u00a0/g, ' ').replace(/\r\n/g, '\n');
}

function ensureRangeInEditor(root: HTMLElement): Range {
  const sel = window.getSelection();
  if (sel?.rangeCount && root.contains(sel.anchorNode)) {
    return sel.getRangeAt(0);
  }
  const r = document.createRange();
  r.selectNodeContents(root);
  r.collapse(false);
  sel?.removeAllRanges();
  sel?.addRange(r);
  return r;
}

function wrapSelection(root: HTMLElement, before: string, after: string) {
  root.focus();
  const sel = window.getSelection();
  if (!sel) return;
  const range = ensureRangeInEditor(root);
  const selected = range.toString();
  const middle = selected || '';
  const repl = before + middle + after;
  range.deleteContents();
  const tn = document.createTextNode(repl);
  range.insertNode(tn);
  const pos = middle ? repl.length : before.length;
  const nr = document.createRange();
  nr.setStart(tn, Math.min(pos, tn.textContent?.length ?? 0));
  nr.collapse(true);
  sel.removeAllRanges();
  sel.addRange(nr);
}

function insertAtCaret(root: HTMLElement, text: string) {
  root.focus();
  const sel = window.getSelection();
  if (!sel) return;
  const range = ensureRangeInEditor(root);
  range.deleteContents();
  const tn = document.createTextNode(text);
  range.insertNode(tn);
  const nr = document.createRange();
  nr.setStartAfter(tn);
  nr.collapse(true);
  sel.removeAllRanges();
  sel.addRange(nr);
}

function getInitials(name: string): string {
  const words = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return '?';
  return words
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');
}

function roleBadgeStyles(role: string): string {
  const r = String(role || '').toUpperCase();
  if (r === 'DEAN' || r === 'ADMIN') return 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/40';
  if (r === 'LECTURER' || r === 'TEACHER' || r === 'ADVISOR' || r === 'TA' || r === 'HEAD')
    return 'bg-[#7c4dff]/25 text-violet-200 ring-1 ring-[#7c4dff]/45';
  if (r === 'STUDENT') return 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/35';
  return 'bg-zinc-600/50 text-zinc-200 ring-1 ring-zinc-500/40';
}

export type DiscussionRichComposerProps = {
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  variant: 'hybrid' | 'legacy';
  disabled?: boolean;
  isPending?: boolean;
  canSend?: boolean;
  maxLength?: number;
  /** When set, @… shows a filtered member list above the editor */
  mentionMembers?: DiscussionMentionMember[];
  onAttach?: () => void;
  /** Show a “Send” label next to the send icon (hybrid / Slack-style composer). */
  showSendLabel?: boolean;
  /** Label for the send button when `showSendLabel` is true (e.g. “Reply” in thread drawer). */
  sendButtonLabel?: string;
  /** In-progress multipart uploads (PENDING) with 0–100 progress. */
  pendingUploads?: Array<{
    id: string;
    fileName: string;
    progress: number;
    onCancel: () => void;
  }>;
  /** Files ready to link on send (after upload completed). */
  stagedFiles?: Array<{ id: string; name: string; onRemove: () => void }>;
};

export function DiscussionRichComposer({
  value,
  onChange,
  placeholder,
  variant,
  disabled = false,
  isPending = false,
  canSend = true,
  maxLength = DEFAULT_MAX,
  mentionMembers,
  onAttach,
  showSendLabel = false,
  sendButtonLabel = 'Send',
  pendingUploads,
  stagedFiles
}: DiscussionRichComposerProps) {
  const editorRef = useRef<HTMLDivElement>(null);
  const syncingRef = useRef(false);
  const [editorFocused, setEditorFocused] = useState(false);
  const [mentionHighlightIdx, setMentionHighlightIdx] = useState(0);
  const mentionRowRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [slashHighlightIdx, setSlashHighlightIdx] = useState(0);
  const slashRowRefs = useRef<(HTMLButtonElement | null)[]>([]);
  /** After Escape, hide @ menu until the tail changes (see `mentionMenuOpen`). */
  const [mentionEscBlock, setMentionEscBlock] = useState<string | null>(null);
  const [slashEscBlock, setSlashEscBlock] = useState<string | null>(null);

  const mentionTail = useMemo(() => /(?:^|\s)@([\w.-]*)$/.exec(value), [value]);
  const mentionFilter = (mentionTail?.[1] ?? '').toLowerCase();

  const slashTail = useMemo(() => /(?:^|\s)\/([\w-]*)$/.exec(value), [value]);
  const slashFilter = (slashTail?.[1] ?? '').toLowerCase();

  const filteredMentions = useMemo(() => {
    const rows = mentionMembers ?? [];
    if (rows.length === 0) return [];
    if (!mentionFilter) return rows;
    return rows.filter((r) => {
      const name = r.user.full_name.toLowerCase();
      const num = String(r.user.number || '')
        .toLowerCase()
        .trim();
      const first = r.user.full_name.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
      return (
        name.includes(mentionFilter) ||
        (num && num.includes(mentionFilter)) ||
        (first && first.startsWith(mentionFilter))
      );
    });
  }, [mentionMembers, mentionFilter]);

  const filteredSlash = useMemo(() => {
    if (!slashFilter) return SLASH_ITEMS;
    const prefix = `/${slashFilter}`.toLowerCase();
    return SLASH_ITEMS.filter((row) => row.label.toLowerCase().startsWith(prefix));
  }, [slashFilter]);

  /** Typing must not depend on `canSend` (hybrid channel gates send until there is text, which would lock an empty editor). */
  const editorInteractive = !disabled && !isPending;

  const mentionMenuOpen = Boolean(
    mentionTail &&
      (mentionMembers?.length ?? 0) > 0 &&
      editorFocused &&
      editorInteractive &&
      (!mentionEscBlock || mentionTail[0] !== mentionEscBlock)
  );

  const slashMenuOpen = Boolean(
    slashTail && editorFocused && editorInteractive && (!slashEscBlock || slashTail[0] !== slashEscBlock)
  );

  useEffect(() => {
    setMentionHighlightIdx((i) => {
      const max = Math.max(0, filteredMentions.length - 1);
      return Math.min(i, max);
    });
  }, [mentionFilter, filteredMentions.length]);

  useEffect(() => {
    setSlashHighlightIdx((i) => {
      const max = Math.max(0, filteredSlash.length - 1);
      return Math.min(i, max);
    });
  }, [slashFilter, filteredSlash.length]);

  useEffect(() => {
    const el = mentionRowRefs.current[mentionHighlightIdx];
    el?.scrollIntoView({ block: 'nearest' });
  }, [mentionHighlightIdx, mentionMenuOpen]);

  useEffect(() => {
    const el = slashRowRefs.current[slashHighlightIdx];
    el?.scrollIntoView({ block: 'nearest' });
  }, [slashHighlightIdx, slashMenuOpen]);

  const emit = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    let t = plainFromEditor(el);
    if (t.length > maxLength) {
      t = t.slice(0, maxLength);
      el.innerText = t;
      const end = document.createRange();
      end.selectNodeContents(el);
      end.collapse(false);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(end);
    }
    syncingRef.current = true;
    onChange(t);
    queueMicrotask(() => {
      syncingRef.current = false;
    });
  }, [onChange, maxLength]);

  useEffect(() => {
    const el = editorRef.current;
    if (!el || syncingRef.current) return;
    if (value === '') {
      if (el.innerText !== '') el.innerHTML = '';
      return;
    }
    if (document.activeElement === el) return;
    const cur = plainFromEditor(el);
    if (cur !== value) el.innerText = value;
  }, [value]);

  const editorLocked = disabled || isPending;
  const trimmed = value.trim();
  const overLimit = value.length > maxLength;
  const warnLong = value.length >= WARN_LENGTH && !overLimit;
  const sendReady = canSend && !isPending && trimmed.length > 0 && !overLimit;

  const applyPlainText = useCallback(
    (nextPlain: string, caretOffset: number) => {
      syncingRef.current = true;
      onChange(nextPlain);
      const el = editorRef.current;
      if (el) {
        el.innerText = nextPlain;
        el.focus();
        const tn = el.firstChild;
        const sel = window.getSelection();
        if (tn && tn.nodeType === Node.TEXT_NODE && sel) {
          const len = tn.textContent?.length ?? 0;
          const pos = Math.max(0, Math.min(caretOffset, len));
          const r = document.createRange();
          r.setStart(tn, pos);
          r.collapse(true);
          sel.removeAllRanges();
          sel.addRange(r);
        }
      }
      queueMicrotask(() => {
        syncingRef.current = false;
      });
    },
    [onChange]
  );

  const pickMention = useCallback(
    (r: DiscussionMentionMember) => {
      if (!mentionTail) return;
      const before = value.slice(0, value.length - mentionTail[0].length);
      const token = r.user.full_name.trim().split(/\s+/)[0] ?? r.user.number ?? String(r.userId);
      const tail = `@${token} `;
      const next = `${before}${tail}`;
      setMentionEscBlock(null);
      applyPlainText(next, next.length);
    },
    [mentionTail, value, applyPlainText]
  );

  const pickSlash = useCallback(
    (row: (typeof SLASH_ITEMS)[number]) => {
      if (!slashTail) return;
      const before = value.slice(0, value.length - slashTail[0].length);
      const next = `${before}${row.insert}`;
      setSlashEscBlock(null);
      applyPlainText(next, next.length);
    },
    [slashTail, value, applyPlainText]
  );

  const runWrap = (before: string, after: string) => {
    if (editorLocked) return;
    const el = editorRef.current;
    if (!el) return;
    wrapSelection(el, before, after);
    emit();
  };

  const insertText = (text: string) => {
    if (editorLocked) return;
    const el = editorRef.current;
    if (!el) return;
    insertAtCaret(el, text);
    emit();
  };

  const onPaste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    if (editorLocked) return;
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    const el = editorRef.current;
    if (!el) return;
    try {
      document.execCommand('insertText', false, text);
    } catch {
      insertAtCaret(el, text);
    }
    emit();
  };

  const onInput = () => emit();

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (mentionMenuOpen) {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (mentionTail) setMentionEscBlock(mentionTail[0]);
        return;
      }
      if (filteredMentions.length > 0) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setMentionHighlightIdx((i) => Math.min(filteredMentions.length - 1, i + 1));
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          setMentionHighlightIdx((i) => Math.max(0, i - 1));
          return;
        }
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          const row = filteredMentions[mentionHighlightIdx];
          if (row) pickMention(row);
          return;
        }
      } else if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        return;
      }
    }
    if (slashMenuOpen) {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (slashTail) setSlashEscBlock(slashTail[0]);
        return;
      }
      if (filteredSlash.length > 0) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setSlashHighlightIdx((i) => Math.min(filteredSlash.length - 1, i + 1));
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          setSlashHighlightIdx((i) => Math.max(0, i - 1));
          return;
        }
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          const row = filteredSlash[slashHighlightIdx];
          if (row) pickSlash(row);
          return;
        }
      } else if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (sendReady) {
        e.currentTarget.closest('form')?.requestSubmit();
      }
    }
  };

  const shell =
    variant === 'hybrid'
      ? 'rounded-2xl border border-border bg-muted/30'
      : 'rounded-2xl border border-zinc-800 bg-zinc-900/40';

  const toolbarBtn =
    variant === 'hybrid'
      ? 'h-8 min-w-8 px-2 text-xs font-semibold text-muted-foreground hover:bg-muted/80 hover:text-foreground'
      : 'h-8 min-w-8 px-2 text-xs font-semibold text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100';

  const editorClass =
    variant === 'hybrid'
      ? 'min-h-[88px] max-h-40 w-full overflow-y-auto rounded-xl border-0 bg-muted/35 px-3 py-2.5 text-sm text-foreground outline-none ring-0 focus-visible:ring-0'
      : 'min-h-[88px] max-h-40 w-full overflow-y-auto rounded-xl border-0 bg-zinc-950/55 px-3 py-2.5 text-sm text-zinc-100 outline-none ring-0 focus-visible:ring-0';

  const mentionPanelClass =
    variant === 'hybrid'
      ? 'border-border bg-popover text-popover-foreground'
      : 'border-zinc-700 bg-[#1a1a20] text-zinc-100';

  return (
    <div className={cn('relative flex flex-col', shell)}>
      {mentionMenuOpen ? (
        <div
          className={cn(
            'absolute bottom-full left-0 right-0 z-30 mb-1 max-h-52 overflow-y-auto rounded-xl border p-1 shadow-xl',
            mentionPanelClass
          )}
          role='listbox'
          aria-label='Mention suggestions'
        >
          {filteredMentions.length === 0 ? (
            <div className='px-2 py-2 text-center text-xs text-muted-foreground'>No matching members</div>
          ) : (
            filteredMentions.map((r, idx) => (
              <button
                key={r.userId}
                type='button'
                role='option'
                aria-selected={idx === mentionHighlightIdx}
                ref={(el) => {
                  mentionRowRefs.current[idx] = el;
                }}
                className={cn(
                  'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs',
                  variant === 'hybrid' ? 'hover:bg-muted' : 'hover:bg-zinc-800',
                  idx === mentionHighlightIdx &&
                    (variant === 'hybrid' ? 'bg-muted/80' : 'bg-zinc-800/90 ring-1 ring-zinc-600')
                )}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setMentionHighlightIdx(idx)}
                onClick={() => pickMention(r)}
              >
                <Avatar className={cn('h-7 w-7 border', variant === 'hybrid' ? 'border-border' : 'border-zinc-700')}>
                  <AvatarFallback
                    className={cn('text-[10px]', variant === 'hybrid' ? 'bg-muted' : 'bg-zinc-800 text-zinc-200')}
                  >
                    {getInitials(r.user.full_name)}
                  </AvatarFallback>
                </Avatar>
                <div className='min-w-0 flex-1'>
                  <div className='truncate font-medium'>{r.user.full_name}</div>
                  <span
                    className={cn(
                      'mt-0.5 inline-block rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase',
                      roleBadgeStyles(r.role)
                    )}
                  >
                    {r.role}
                  </span>
                </div>
              </button>
            ))
          )}
        </div>
      ) : null}

      {slashMenuOpen ? (
        <div
          className={cn(
            'absolute bottom-full left-0 right-0 z-30 mb-1 max-h-52 overflow-y-auto rounded-xl border p-1 shadow-xl',
            mentionPanelClass
          )}
          role='listbox'
          aria-label='Slash commands'
        >
          {filteredSlash.length === 0 ? (
            <div className='px-2 py-2 text-center text-xs text-muted-foreground'>No matching commands</div>
          ) : (
            filteredSlash.map((row, idx) => (
              <button
                key={row.label}
                type='button'
                role='option'
                aria-selected={idx === slashHighlightIdx}
                ref={(el) => {
                  slashRowRefs.current[idx] = el;
                }}
                className={cn(
                  'flex w-full flex-col items-start rounded-lg px-2 py-1.5 text-left text-xs',
                  variant === 'hybrid' ? 'hover:bg-muted' : 'hover:bg-zinc-800',
                  idx === slashHighlightIdx &&
                    (variant === 'hybrid' ? 'bg-muted/80' : 'bg-zinc-800/90 ring-1 ring-zinc-600')
                )}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setSlashHighlightIdx(idx)}
                onClick={() => pickSlash(row)}
              >
                <span className='font-medium'>{row.label}</span>
                {row.hint ? <span className='text-[10px] text-muted-foreground'>{row.hint}</span> : null}
              </button>
            ))
          )}
        </div>
      ) : null}

      <div
        className={cn(
          'flex flex-wrap items-center gap-0.5 border-b px-2 py-1.5',
          variant === 'hybrid' ? 'border-border/80' : 'border-zinc-800/80'
        )}
      >
        <Button type='button' variant='ghost' size='sm' className={toolbarBtn} title='Bold' onClick={() => runWrap('**', '**')}>
          B
        </Button>
        <Button type='button' variant='ghost' size='sm' className={toolbarBtn} title='Italic' onClick={() => runWrap('_', '_')}>
          <Icons.italic className='h-4 w-4' />
        </Button>
        <Button
          type='button'
          variant='ghost'
          size='sm'
          className={toolbarBtn}
          title='Strikethrough'
          onClick={() => runWrap('~~', '~~')}
        >
          <IconStrikethrough className='h-4 w-4' />
        </Button>
        <Button type='button' variant='ghost' size='sm' className={toolbarBtn} title='Inline code' onClick={() => runWrap('`', '`')}>
          <Icons.code className='h-4 w-4' />
        </Button>
        <Button type='button' variant='ghost' size='sm' className={toolbarBtn} title='Bullet line' onClick={() => insertText('\u2022 ')}>
          <IconList className='h-4 w-4' />
        </Button>
        <Button type='button' variant='ghost' size='sm' className={toolbarBtn} title='Quote' onClick={() => insertText('> ')}>
          <IconBlockquote className='h-4 w-4' />
        </Button>
        <span className={cn('mx-1 h-4 w-px shrink-0', variant === 'hybrid' ? 'bg-border' : 'bg-zinc-700')} aria-hidden />
        <Button
          type='button'
          variant='ghost'
          size='sm'
          className={toolbarBtn}
          title='Attach file'
          onClick={() => (onAttach ? onAttach() : toast.message('Attachments are not wired for this composer yet.'))}
        >
          <Icons.paperclip className='h-4 w-4' />
        </Button>
        <Popover>
          <PopoverTrigger asChild>
            <Button type='button' variant='ghost' size='sm' className={toolbarBtn} title='Emoji'>
              <IconMoodSmile className='h-4 w-4' />
            </Button>
          </PopoverTrigger>
          <PopoverContent className='w-64 p-2' align='start'>
            <p className='mb-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground'>Emoji</p>
            <div className='grid grid-cols-8 gap-0.5'>
              {EMOJI_GRID.map((em) => (
                <button
                  key={em}
                  type='button'
                  className='flex h-8 items-center justify-center rounded text-lg hover:bg-muted'
                  onClick={() => insertText(em)}
                >
                  {em}
                </button>
              ))}
            </div>
          </PopoverContent>
        </Popover>
        <Button type='button' variant='ghost' size='sm' className={toolbarBtn} title='Mention' onClick={() => insertText('@')}>
          @
        </Button>
        <Popover>
          <PopoverTrigger asChild>
            <Button type='button' variant='ghost' size='sm' className={toolbarBtn} title='Slash commands'>
              <Icons.slash className='h-4 w-4' />
            </Button>
          </PopoverTrigger>
          <PopoverContent className='w-56 p-1' align='start'>
            <p className='px-2 py-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground'>Commands</p>
            <ul className='max-h-48 overflow-y-auto'>
              {SLASH_ITEMS.map((row) => (
                <li key={row.label}>
                  <button
                    type='button'
                    className='flex w-full flex-col items-start rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted'
                    onClick={() => {
                      insertText(row.insert);
                    }}
                  >
                    <span className='font-medium'>{row.label}</span>
                    {row.hint ? <span className='text-[10px] text-muted-foreground'>{row.hint}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          </PopoverContent>
        </Popover>
      </div>

      <div className='relative px-1 pb-1 pt-0.5'>
        {value.trim() === '' && !editorFocused ? (
          <span
            className={cn(
              'pointer-events-none absolute left-4 top-2 z-[1] text-sm select-none',
              variant === 'hybrid' ? 'text-muted-foreground' : 'text-zinc-500'
            )}
            aria-hidden
          >
            {placeholder}
          </span>
        ) : null}
        <div
          ref={editorRef}
          role='textbox'
          aria-multiline='true'
          aria-placeholder={placeholder}
          contentEditable={!editorLocked}
          suppressContentEditableWarning
          data-placeholder={placeholder}
          onInput={onInput}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onFocus={() => setEditorFocused(true)}
          onBlur={() => {
            setEditorFocused(false);
            setMentionEscBlock(null);
            setSlashEscBlock(null);
          }}
          className={editorClass}
        />
      </div>

      {pendingUploads && pendingUploads.length > 0 ? (
        <div className='space-y-2 px-2 pb-2'>
          {pendingUploads.map((u) => (
            <div
              key={u.id}
              className={cn(
                'overflow-hidden rounded-lg border',
                variant === 'hybrid' ? 'border-border/80 bg-muted/25' : 'border-zinc-700 bg-zinc-900/50'
              )}
            >
              <div className='flex items-center gap-2 px-2.5 py-2'>
                <span
                  className={cn(
                    'flex h-7 w-7 shrink-0 items-center justify-center rounded text-[8px] font-bold ring-1',
                    variant === 'hybrid'
                      ? 'bg-background text-rose-200 ring-rose-500/35'
                      : 'bg-zinc-800 text-rose-200 ring-rose-500/35'
                  )}
                >
                  FILE
                </span>
                <div className='min-w-0 flex-1'>
                  <div
                    className={cn(
                      'truncate text-xs font-semibold',
                      variant === 'hybrid' ? 'text-foreground' : 'text-zinc-100'
                    )}
                  >
                    {u.fileName}
                  </div>
                  <div className='text-[10px] text-muted-foreground'>Uploading… {u.progress}%</div>
                </div>
                <button
                  type='button'
                  className='shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground'
                  aria-label='Cancel upload'
                  onClick={() => u.onCancel()}
                >
                  <Icons.close className='h-3.5 w-3.5' />
                </button>
              </div>
              <div className={cn('h-1 w-full', variant === 'hybrid' ? 'bg-muted' : 'bg-zinc-800')}>
                <div
                  className='h-full bg-primary transition-[width] duration-150'
                  style={{ width: `${Math.min(100, Math.max(0, u.progress))}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {stagedFiles && stagedFiles.length > 0 ? (
        <div className='flex flex-wrap gap-1.5 px-2 pb-2'>
          {stagedFiles.map((s) => (
            <span
              key={s.id}
              className={cn(
                'inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[10px]',
                variant === 'hybrid'
                  ? 'border-border/80 bg-muted/40 text-foreground'
                  : 'border-zinc-600 bg-zinc-800/80 text-zinc-200'
              )}
            >
              <span className='min-w-0 truncate'>{s.name}</span>
              <button
                type='button'
                className='shrink-0 rounded p-0.5 hover:bg-background/20'
                aria-label='Remove attachment'
                onClick={() => s.onRemove()}
              >
                <Icons.close className='h-3 w-3' />
              </button>
            </span>
          ))}
        </div>
      ) : null}

      <div
        className={cn(
          'flex items-center justify-between gap-2 border-t px-2 py-1.5',
          variant === 'hybrid' ? 'border-border/80' : 'border-zinc-800/80'
        )}
      >
        <div className='flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5'>
          {showSendLabel ? (
            <span className={cn('text-[11px]', variant === 'hybrid' ? 'text-muted-foreground' : 'text-zinc-500')}>
              Enter to reply
            </span>
          ) : null}
          <span
            className={cn(
              'text-[11px] tabular-nums',
              variant === 'hybrid' ? 'text-muted-foreground' : 'text-zinc-500',
              overLimit && 'font-medium text-amber-600 dark:text-amber-400',
              warnLong && 'font-medium text-amber-600 dark:text-amber-400'
            )}
          >
            {value.length} / {maxLength}
          </span>
        </div>
        <Button
          type='submit'
          size={showSendLabel ? 'sm' : 'icon'}
          disabled={!sendReady}
          className={cn(
            'shrink-0 transition-colors',
            showSendLabel
              ? cn(
                  'h-9 gap-1.5 rounded-xl px-3 text-xs font-semibold',
                  variant === 'hybrid' &&
                    (sendReady
                      ? 'bg-primary text-primary-foreground hover:bg-primary/90'
                      : 'opacity-40'),
                  variant === 'legacy' &&
                    (sendReady
                      ? 'bg-[#7c4dff] text-white hover:bg-[#6b3fe6]'
                      : 'border border-zinc-700 bg-zinc-800 text-zinc-500')
                )
              : cn(
                  'h-9 w-9 rounded-full',
                  variant === 'hybrid' &&
                    (sendReady ? 'bg-primary text-primary-foreground hover:bg-primary/90' : 'opacity-40'),
                  variant === 'legacy' &&
                    (sendReady
                      ? 'bg-[#7c4dff] text-white hover:bg-[#6b3fe6]'
                      : 'border border-zinc-700 bg-zinc-800 text-zinc-500')
                )
          )}
          title='Send'
        >
          <Icons.send className='h-4 w-4' />
          {showSendLabel ? <span>{sendButtonLabel}</span> : null}
        </Button>
      </div>
    </div>
  );
}
