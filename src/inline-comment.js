export const inlineCommentSurface = 'openchamber-inline-comment';

export function commentKey(ref) {
  return `${ref.page.objectNumber}:${ref.kind}:${ref.objectNumber ?? ref.baseIndex}`;
}

export function inlineCommentTarget(annotations) {
  const selected = annotations?.selection.getSelected();
  if (selected?.length !== 1) return null;
  const [annotation] = selected;
  return ['highlight', 'underline', 'strikeout', 'squiggly', 'text'].includes(annotation.subtype)
    ? annotation
    : null;
}

// Use the viewer's own component runtime so this card can live in its anchored
// annotation overlay, including in fullscreen and when the page is zoomed.
export function createInlineComment(jsx, useState, useRef, useEffect, useLayoutEffect) {
  return function InlineComment({ thread, comments, writable, focusRequest, close, label }) {
    const original = thread.root.contents ?? '';
    const [draft, setDraft] = useState(null);
    const [dismissed, dismiss] = useState(false);
    const [isSaving, setSaving] = useState(false);
    const [error, setError] = useState(false);
    const saving = useRef(false);
    const editor = useRef(null);
    const value = draft ?? original;
    const explicit = Boolean(focusRequest);
    const canEdit = writable && comments.canSetText(thread.root.ref);
    useEffect(() => { if (focusRequest) dismiss(false); }, [focusRequest]);
    useLayoutEffect(() => {
      if (focusRequest && !dismissed) editor.current?.focus({ preventScroll: true });
    }, [focusRequest, dismissed, canEdit]);
    if (dismissed || (!explicit && !original.trim() && !thread.replies.length)) return null;

    async function save() {
      if (saving.current) return false;
      if (!canEdit || draft === null || value === original) return true;
      saving.current = true;
      setSaving(true);
      setError(false);
      try {
        await comments.setText(thread.root.ref, value);
        setDraft(null);
        return true;
      } catch {
        setError(true);
        return false;
      } finally {
        saving.current = false;
        setSaving(false);
      }
    }

    function dismissCard() {
      setDraft(null);
      dismiss(true);
      close();
    }

    return jsx('section', {
      part: 'inline-comment',
      role: 'region',
      'aria-label': label('Comment', '批注评论'),
      onFocusOut: event => {
        if (!event.currentTarget.contains(event.relatedTarget)) void save();
      },
      onKeyDown: event => {
        if (event.isComposing) return;
        if (event.key === 'Escape' && !saving.current) {
          event.stopPropagation();
          dismissCard();
        } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          event.stopPropagation();
          void save();
        }
      },
      children: [
        jsx('div', {
          className: 'oc-inline-comment-heading',
          children: [
            jsx('strong', { children: label('Comment', '批注评论') }),
            jsx('button', {
              type: 'button',
              'aria-label': label('Close comment', '关闭评论'),
              disabled: isSaving,
              onClick: () => { void save().then(saved => { if (saved) dismissCard(); }); },
              children: '×',
            }),
          ],
        }),
        canEdit ? jsx('div', {
          className: 'oc-inline-comment-editor',
          children: [
            jsx('div', { 'aria-hidden': true, children: `${value}\u200b` }),
            jsx('textarea', {
              ref: editor,
              'aria-label': label('Edit comment', '编辑评论'),
              placeholder: label('Add a comment…', '添加评论…'),
              rows: 3,
              value,
              readOnly: isSaving,
              onInput: event => setDraft(event.currentTarget.value),
            }),
          ],
        }) : jsx('p', { children: original }),
        thread.replies.length > 0 && jsx('div', {
          className: 'oc-inline-comment-replies',
          children: thread.replies.map(reply => jsx('p', { children: reply.contents }, commentKey(reply.ref))),
        }),
        (draft !== null && draft !== original || error) && jsx('div', {
          className: 'oc-inline-comment-actions',
          children: [
            error && jsx('span', { role: 'alert', children: label('Could not save the comment.', '评论保存失败。') }),
            jsx('button', { type: 'button', disabled: isSaving, onClick: () => void save(), children: label('Save', '保存') }),
          ],
        }),
      ],
    });
  };
}
