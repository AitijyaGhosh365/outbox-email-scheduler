import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { addDays, format, setHours, setMinutes, startOfMinute } from 'date-fns';
import { toast } from 'sonner';
import {
  AlignLeft,
  ArrowLeft,
  Bold,
  Calendar,
  Clock,
  Eraser,
  Image as ImageIcon,
  IndentIncrease,
  Italic,
  Link2,
  List,
  ListOrdered,
  Pencil,
  Quote,
  Redo2,
  Underline,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { useMe } from '../components/Sidebar';
import { SenderSelectRow } from '../components/SendersModal';
import { Button, IconButton, Spinner } from '../components/ui';
import { cn, parseLeadFile } from '../lib/utils';
import type { Recipient } from '../lib/types';

const exec = (command: string, value?: string) => {
  document.execCommand(command, false, value);
};

export default function ComposePage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: me } = useMe();

  const [senderId, setSenderId] = useState<string>('');
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [subject, setSubject] = useState('');
  const [delayMs, setDelayMs] = useState('2000');
  const [hourlyLimit, setHourlyLimit] = useState('200');
  const [startAt, setStartAt] = useState<Date | null>(null);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [draftTime, setDraftTime] = useState<string>('');
  const [editorEmpty, setEditorEmpty] = useState(true);
  const [sending, setSending] = useState(false);
  const [uploadStats, setUploadStats] = useState<{ duplicates: number; invalid: number } | null>(
    null,
  );

  const editorRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const imageRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!me) return;
    const def = me.senders.find((s) => s.isDefault) ?? me.senders[0];
    if (def && !senderId) setSenderId(def.id);
    if (me.defaults) {
      setDelayMs((prev) => (prev === '2000' ? String(me.defaults.delayMs) : prev));
      setHourlyLimit((prev) =>
        prev === '200' ? String(me.defaults.hourlyLimit) : prev,
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);

  const sender = me?.senders.find((s) => s.id === senderId) ?? me?.senders[0];
  const isFuture = Boolean(startAt && startAt.getTime() > Date.now() + 60_000);

  const handleFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = parseLeadFile(text);
      if (!parsed.recipients.length) {
        toast.error('No email addresses found in that file');
        return;
      }

      setRecipients((prev) => {
        const seen = new Set(prev.map((r) => r.email));
        const merged = [...prev];
        for (const r of parsed.recipients) {
          if (!seen.has(r.email)) {
            seen.add(r.email);
            merged.push(r);
          }
        }
        return merged;
      });

      setUploadStats({
        duplicates: parsed.duplicates,
        invalid: parsed.invalidLines,
      });

      toast.success(
        `${parsed.recipients.length} email address${parsed.recipients.length === 1 ? '' : 'es'} detected in ${file.name}`,
      );
    } catch {
      toast.error('Could not read that file');
    }
  };

  const openPopover = () => {
    // Default the picker to today (not tomorrow) so quick picks and manual
    // entries can't silently land on the wrong date.
    setDraftTime(format(startAt ?? new Date(), "yyyy-MM-dd'T'HH:mm"));
    setPopoverOpen(true);
  };

  /** Manual recipient entry shared by the inline input. */
  const addManualRecipient = (raw: string) => {
    const email = raw.replace(/,$/, '').trim().toLowerCase();
    if (!email) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      toast.error('That does not look like an email address');
      return;
    }
    setRecipients((prev) => {
      if (prev.some((r) => r.email === email)) {
        toast.info(`${email} is already in the list`);
        return prev;
      }
      return [...prev, { email }];
    });
  };

  /** Inline image insert (local only — nothing is uploaded to the server). */
  const insertImageFile = (file: File) => {
    if (file.size > 2 * 1024 * 1024) {
      toast.error('Image too large (max 2 MB)');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      editorRef.current?.focus();
      exec('insertImage', String(reader.result));
      setEditorEmpty(false);
    };
    reader.readAsDataURL(file);
  };

  const applyQuick = (date: Date) => {
    setStartAt(date);
    // Keep the datetime input in sync, otherwise "Done" re-reads the stale
    // draft value and silently overwrites the quick selection.
    setDraftTime(format(date, "yyyy-MM-dd'T'HH:mm"));
  };

  const submit = async () => {
    const html = editorRef.current?.innerHTML?.trim() ?? '';
    if (!subject.trim()) return toast.error('Add a subject');
    if (!html || editorEmpty) return toast.error('Write an email body');
    if (!recipients.length) return toast.error('Upload a list of leads first');
    if (!sender) return toast.error('Pick a sender address');

    const effectiveStart = startAt ?? new Date(Date.now() + 5000);
    setSending(true);
    try {
      const created = await api.createBatch({
        subject: subject.trim(),
        html,
        startAt: effectiveStart.toISOString(),
        delayMs: Number(delayMs) || 0,
        hourlyLimit: Math.max(1, Number(hourlyLimit) || 200),
        senderId: sender.id,
        recipients,
      });

      toast.success(
        `Scheduled ${created.scheduledCount} email${created.scheduledCount === 1 ? '' : 's'} from ${
          sender.email
        }`,
      );
      await qc.invalidateQueries({ queryKey: ['emails'] });
      await qc.invalidateQueries({ queryKey: ['me'] });
      navigate('/');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const visibleChips = recipients.slice(0, 3);
  const overflow = recipients.length - visibleChips.length;

  const quickOptions = useMemo(() => {
    const tomorrow = addDays(new Date(), 1);
    return [
      { label: 'Tomorrow', date: setMinutes(setHours(tomorrow, 9), 0) },
      { label: 'Tomorrow, 10:00 AM', date: setMinutes(setHours(tomorrow, 10), 0) },
      { label: 'Tomorrow, 11:00 AM', date: setMinutes(setHours(tomorrow, 11), 0) },
      { label: 'Tomorrow, 3:00 PM', date: setMinutes(setHours(tomorrow, 15), 0) },
    ];
  }, []);

  return (
    <div className="flex h-full flex-col bg-white">
      {/* top bar */}
      <div className="flex h-[52px] shrink-0 items-center gap-2 px-3 sm:px-5">
        <IconButton label="Back" onClick={() => navigate(-1)}>
          <ArrowLeft className="h-4 w-4" />
        </IconButton>
        <h1 className="min-w-0 flex-1 truncate text-[17px] font-medium tracking-tight text-ink-900 sm:text-[19px]">
          Compose New Email
        </h1>

        <div className="flex shrink-0 items-center gap-1.5">
          <IconButton label="Save draft" onClick={() => toast.success('Draft saved locally')}>
            <Pencil className="h-3.5 w-3.5" />
          </IconButton>
          <IconButton label="Send later" onClick={openPopover}>
            <Clock className="h-4 w-4" />
          </IconButton>
          <Button
            size="sm"
            loading={sending}
            onClick={submit}
            variant={isFuture ? 'outline' : 'primary'}
            className="h-8 rounded-full px-4"
          >
            {isFuture ? 'Send Later' : 'Send'}
          </Button>
        </div>
      </div>

      <div className="relative min-h-0 flex-1 overflow-y-auto px-4 pb-10 sm:px-5">
        <div className="mx-auto w-full max-w-[700px] pt-1">
          {/* From */}
          <Row label="From">
            <SenderSelectRow value={senderId} onChange={setSenderId} />
          </Row>

          {/* To */}
          <Row label="To">
            <div className="flex min-h-8 flex-wrap items-center gap-1.5">
              {visibleChips.map((r) => (
                <span
                  key={r.email}
                  className="inline-flex h-6 items-center gap-1 rounded-full border border-brand-300 bg-brand-50 pl-2 pr-1 text-[11px] text-brand-800"
                >
                  {r.email}
                  <button
                    onClick={() =>
                      setRecipients((prev) => prev.filter((p) => p.email !== r.email))
                    }
                    className="grid h-4 w-4 place-items-center rounded-full text-brand-600 hover:bg-brand-100"
                    aria-label={`Remove ${r.email}`}
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </span>
              ))}
              {overflow > 0 && (
                <span className="inline-flex h-6 items-center rounded-full bg-[#F5F6F7] px-2 text-[11px] text-ink-500">
                  +{overflow}
                </span>
              )}

              <input
                placeholder={recipients.length ? 'Add another email…' : 'recipient@example.com'}
                className="min-w-[140px] flex-1 bg-transparent py-1 text-[12px] text-ink-900 outline-none placeholder:text-ink-400"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ',') {
                    e.preventDefault();
                    const target = e.target as HTMLInputElement;
                    addManualRecipient(target.value);
                    target.value = '';
                  }
                }}
              />

              <button
                onClick={() => fileRef.current?.click()}
                className="ml-auto inline-flex shrink-0 items-center gap-1 text-[11.5px] font-medium text-brand-700 hover:text-brand-800"
              >
                <Upload className="h-3 w-3" /> Upload List
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".csv,.txt,text/csv,text/plain"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleFile(file);
                  e.target.value = '';
                }}
              />
            </div>
          </Row>

          {recipients.length > 0 && (
            <div className="-mt-1 pb-1 text-[10.5px] text-ink-400 sm:pl-[104px]">
              {recipients.length} email address{recipients.length === 1 ? '' : 'es'} detected
              {uploadStats?.duplicates ? ` · ${uploadStats.duplicates} duplicate(s) skipped` : ''}
              {uploadStats?.invalid ? ` · ${uploadStats.invalid} line(s) ignored` : ''}
            </div>
          )}

          {/* Subject */}
          <Row label="Subject">
            <input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Subject"
              className="ghost-line-input"
            />
          </Row>

          {/* delay + hourly limit */}
          <div className="flex flex-wrap items-center gap-3 py-3">
            <span className="shrink-0 text-[11.5px] text-ink-500 sm:w-[104px]">
              Delay between 2 emails
            </span>
            <input
              value={delayMs}
              onChange={(e) => setDelayMs(e.target.value.replace(/\D/g, '').slice(0, 6))}
              className="h-7 w-[62px] rounded-md border border-line bg-[#FAFAFA] text-center text-[11.5px] tabular-nums outline-none focus:border-brand-400"
            />
            <span className="shrink-0 text-[11.5px] text-ink-500">Hourly Limit</span>
            <input
              value={hourlyLimit}
              onChange={(e) => setHourlyLimit(e.target.value.replace(/\D/g, '').slice(0, 6))}
              className="h-7 w-[62px] rounded-md border border-line bg-[#FAFAFA] text-center text-[11.5px] tabular-nums outline-none focus:border-brand-400"
            />
            <span className="hidden text-[10.5px] text-ink-400 sm:ml-auto sm:block">
              ms between sends · emails/hour{sender?.hourlyLimit ? ` (sender cap ${sender.hourlyLimit})` : ''}
            </span>
          </div>

          {/* editor */}
          <div className="rounded-lg border border-line">
            <div className="relative">
              <div
                ref={editorRef}
                contentEditable
                suppressContentEditableWarning
                onInput={(e) => {
                  const el = e.currentTarget;
                  const empty = !el.textContent?.trim();
                  setEditorEmpty(empty);
                }}
                className="min-h-[420px] w-full px-6 pb-16 pt-[52px] text-[13px] leading-relaxed text-ink-900 outline-none"
              />
              {editorEmpty && (
                <span className="pointer-events-none absolute left-6 top-[52px] text-[13px] text-ink-400">
                  Type Your Reply...
                </span>
              )}

              {/* toolbar floats over the top edge like the design */}
              <div className="absolute left-3 right-3 top-3 flex items-center gap-0.5 rounded-md bg-white/95 px-1 py-1 shadow-[0_1px_2px_rgba(16,24,40,0.06)] ring-1 ring-[#F0F1F3]">
                <ToolbarButton label="Undo" onClick={() => exec('undo')}>
                  <Undo2 className="h-3.5 w-3.5" />
                </ToolbarButton>
                <ToolbarButton label="Redo" onClick={() => exec('redo')}>
                  <Redo2 className="h-3.5 w-3.5" />
                </ToolbarButton>
                <Divider />
                <select
                  onChange={(e) => exec('fontSize', e.target.value)}
                  defaultValue="3"
                  className="h-6 w-10 rounded border-0 bg-transparent text-[11px] text-ink-500 outline-none"
                  title="Font size"
                >
                  <option value="2">S</option>
                  <option value="3">M</option>
                  <option value="5">L</option>
                </select>
                <Divider />
                <ToolbarButton label="Bold" onClick={() => exec('bold')}>
                  <Bold className="h-3.5 w-3.5" />
                </ToolbarButton>
                <ToolbarButton label="Italic" onClick={() => exec('italic')}>
                  <Italic className="h-3.5 w-3.5" />
                </ToolbarButton>
                <ToolbarButton label="Underline" onClick={() => exec('underline')}>
                  <Underline className="h-3.5 w-3.5" />
                </ToolbarButton>
                <Divider />
                <ToolbarButton label="Align left" onClick={() => exec('justifyLeft')}>
                  <AlignLeft className="h-3.5 w-3.5" />
                </ToolbarButton>
                <ToolbarButton label="Bulleted list" onClick={() => exec('insertUnorderedList')}>
                  <List className="h-3.5 w-3.5" />
                </ToolbarButton>
                <ToolbarButton label="Numbered list" onClick={() => exec('insertOrderedList')}>
                  <ListOrdered className="h-3.5 w-3.5" />
                </ToolbarButton>
                <ToolbarButton label="Indent" onClick={() => exec('indent')}>
                  <IndentIncrease className="h-3.5 w-3.5" />
                </ToolbarButton>
                <ToolbarButton label="Quote" onClick={() => exec('formatBlock', 'blockquote')}>
                  <Quote className="h-3.5 w-3.5" />
                </ToolbarButton>
                <ToolbarButton
                  label="Insert link"
                  onClick={() => {
                    const url = window.prompt('Link URL');
                    if (url) exec('createLink', url);
                  }}
                >
                  <Link2 className="h-3.5 w-3.5" />
                </ToolbarButton>
                <ToolbarButton label="Insert image" onClick={() => imageRef.current?.click()}>
                  <ImageIcon className="h-3.5 w-3.5" />
                </ToolbarButton>
                <ToolbarButton label="Clear formatting" onClick={() => exec('removeFormat')}>
                  <Eraser className="h-3.5 w-3.5" />
                </ToolbarButton>
                <input
                  ref={imageRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) insertImageFile(file);
                    e.target.value = '';
                  }}
                />
              </div>
            </div>
          </div>

          <p className="mt-3 text-[10.5px] leading-relaxed text-ink-400">
            Emails are queued as BullMQ delayed jobs. The {isFuture ? 'chosen' : 'current'} time
            plus the delay decides each send slot; the hourly limit is enforced in Redis per
            sender and overflow rolls into the next window.
          </p>
        </div>

        {/* Send Later popover */}
        {popoverOpen && (
          <div className="absolute right-2 top-1 z-30 w-[266px] rounded-lg border border-line bg-white p-3 shadow-pop sm:right-6">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-[13px] font-semibold text-ink-900">Send Later</h3>
              <IconButton label="Close" onClick={() => setPopoverOpen(false)}>
                <X className="h-3.5 w-3.5" />
              </IconButton>
            </div>

            <label className="mb-1 block text-[10px] text-ink-400">Pick date &amp; time</label>
            <div className="relative mb-3">
              <input
                type="datetime-local"
                value={draftTime}
                onChange={(e) => setDraftTime(e.target.value)}
                className="h-8 w-full rounded-md border border-line bg-white px-2 pr-7 text-[11.5px] text-ink-700 outline-none focus:border-brand-400"
              />
              <Calendar className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-400" />
            </div>

            <div className="space-y-0.5">
              {quickOptions.map((opt) => (
                <button
                  key={opt.label}
                  onClick={() => applyQuick(startOfMinute(opt.date))}
                  className={cn(
                    'block w-full rounded px-2 py-1.5 text-left text-[11.5px] text-ink-700 hover:bg-[#F7F8F9]',
                    startAt && Math.abs(startAt.getTime() - opt.date.getTime()) < 60_000
                      ? 'bg-brand-50 text-brand-700'
                      : '',
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="mt-3 flex items-center justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setStartAt(null);
                  setPopoverOpen(false);
                }}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className="rounded-full px-4"
                onClick={() => {
                  const parsed = draftTime ? new Date(draftTime) : null;
                  if (!parsed || Number.isNaN(parsed.getTime())) {
                    toast.error('Pick a valid date and time');
                    return;
                  }
                  if (parsed.getTime() < Date.now() + 30_000) {
                    toast.error('Pick a time at least 30 seconds from now');
                    return;
                  }
                  setStartAt(parsed);
                  setPopoverOpen(false);
                  toast.success(`Scheduled for ${format(parsed, 'MMM d, h:mm a')}`);
                }}
              >
                Done
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* footer status */}
      <div className="flex h-10 shrink-0 items-center gap-2 border-t border-[#F3F4F6] px-3 text-[10.5px] text-ink-400 sm:px-5">
        {sending ? (
          <>
            <Spinner className="h-3 w-3" /> Scheduling…
          </>
        ) : (
          <>
            <Clock className="h-3 w-3" />
            {startAt
              ? `First email leaves ${format(startAt, 'MMM d, h:mm a')}`
              : 'First email leaves ~5 seconds after you hit Send'}
            {recipients.length > 0 && ` · ${recipients.length} recipient(s)`}
            {me?.quota && ` · ${me.quota.remaining}/${me.quota.limit} left this hour`}
          </>
        )}
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-start">
      <span className="w-[104px] shrink-0 text-[11.5px] text-ink-500 sm:pt-1.5">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function ToolbarButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="grid h-6 w-6 place-items-center rounded text-ink-500 transition hover:bg-[#F3F4F6] hover:text-ink-900"
    >
      {children}
    </button>
  );
}

function Divider() {
  return <span className="mx-0.5 h-4 w-px bg-[#E9EAEC]" />;
}
