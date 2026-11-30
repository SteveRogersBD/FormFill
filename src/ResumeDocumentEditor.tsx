import { useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { Extension } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TextStyleKit } from '@tiptap/extension-text-style';
import TextAlign from '@tiptap/extension-text-align';
import { documentTargets, type ResumeDocument, type ResumeTextTarget } from './resumeDocument';
import { exportResumeDocumentPdf } from './resumeDocumentPdf';
import type { ResumePdf } from './resumePdf';
import { RESUME_PAGE_WIDTH } from './resumeDocumentLayout';

export interface ResumeDocumentHandle { exportPdf: (name: string) => Promise<ResumePdf>; getDocument: () => ResumeDocument; }
interface Props {
  value: ResumeDocument;
  disabled: boolean;
  onChange: (value: ResumeDocument) => void;
  onSelection: (targets: ResumeTextTarget[]) => void;
  onReady: (handle: ResumeDocumentHandle | null) => void;
}

const spacing = Extension.create({
  name: 'resumeSpacing',
  addGlobalAttributes() {
    return [{ types: ['paragraph', 'heading'], attributes: { lineHeight: {
      default: '1.35', parseHTML: (element) => element.style.lineHeight || '1.35',
      renderHTML: (attrs) => ({ style: `line-height: ${attrs.lineHeight}` }),
    } } }];
  },
});

export function ResumeDocumentEditor({ value, disabled, onChange, onSelection, onReady }: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const [fitWidth, setFitWidth] = useState(true);
  const callbacks = useRef({ onChange, onSelection }); callbacks.current = { onChange, onSelection };
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ blockquote: false, code: false, codeBlock: false, strike: false, trailingNode: false, heading: { levels: [1, 2, 3] }, link: { openOnClick: false } }),
      TextStyleKit.configure({ backgroundColor: false, color: false, lineHeight: false }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }), spacing,
    ],
    content: value,
    editorProps: {
      attributes: { class: 'resume-paper', role: 'textbox', 'aria-label': 'Editable resume document', 'aria-multiline': 'true', spellcheck: 'true' },
      transformPastedHTML: (html) => {
        const source = new DOMParser().parseFromString(html, 'text/html');
        for (const element of source.querySelectorAll<HTMLElement>('[style]')) {
          if (!['Arial', 'ApplyAI Sans', 'Times New Roman', 'Courier New'].includes(element.style.fontFamily.replace(/["']/g, ''))) element.style.removeProperty('font-family');
          if (!/^\d+(\.\d+)?(pt|px)$/.test(element.style.fontSize) || parseFloat(element.style.fontSize) < 6 || parseFloat(element.style.fontSize) > 48) element.style.removeProperty('font-size');
          if (!['1.15', '1.35', '1.5', '1.8'].includes(element.style.lineHeight)) element.style.removeProperty('line-height');
        }
        return source.body.innerHTML;
      },
    },
    onUpdate: ({ editor: current }) => callbacks.current.onChange(current.getJSON() as ResumeDocument),
    onSelectionUpdate: ({ editor: current }) => {
      const { from, to } = current.state.selection;
      const targets = documentTargets(current.getJSON() as ResumeDocument);
      const selected: ResumeTextTarget[] = [];
      let index = 0;
      current.state.doc.descendants((node, position) => {
        if (!node.isTextblock) return;
        const target = targets[index++];
        const start = Math.max(0, from - position - 1);
        const end = Math.min(node.content.size, to - position - 1);
        if (target && end > start) selected.push({ ...target, from: start, to: end, text: target.text.slice(start, end) });
        return false;
      });
      callbacks.current.onSelection(selected);
    },
  });
  useEffect(() => {
    if (editor && JSON.stringify(editor.getJSON()) !== JSON.stringify(value)) editor.commands.setContent(value, { emitUpdate: false });
  }, [editor, value]);
  useEffect(() => { editor?.setEditable(!disabled); }, [editor, disabled]);
  useEffect(() => {
    const element = viewport.current;
    if (!editor || !element) return;
    const resize = () => { editor.view.dom.style.zoom = String(fitWidth ? Math.max(0.3, Math.min(1, (element.clientWidth - 26) / RESUME_PAGE_WIDTH)) : 1); };
    resize();
    const observer = new ResizeObserver(resize); observer.observe(element);
    return () => observer.disconnect();
  }, [editor, fitWidth]);
  useEffect(() => {
    if (!editor) return;
    onReady({ exportPdf: (name) => exportResumeDocumentPdf(editor.view.dom, name), getDocument: () => editor.getJSON() as ResumeDocument });
    return () => onReady(null);
  }, [editor, onReady]);
  const format = useEditorState({ editor, selector: ({ editor: current }) => ({
    bold: current?.isActive('bold') ?? false, italic: current?.isActive('italic') ?? false, underline: current?.isActive('underline') ?? false,
    bullet: current?.isActive('bulletList') ?? false, ordered: current?.isActive('orderedList') ?? false,
    heading: current?.getAttributes('heading').level ?? 0,
    family: current?.getAttributes('textStyle').fontFamily ?? 'ApplyAI Sans', size: current?.getAttributes('textStyle').fontSize ?? ({ 1: '22pt', 2: '12pt', 3: '11pt' }[current?.getAttributes('heading').level as 1 | 2 | 3] || '10.5pt'),
    lineHeight: current?.getAttributes(current.isActive('heading') ? 'heading' : 'paragraph').lineHeight ?? '1.35',
    undo: current?.can().undo() ?? false, redo: current?.can().redo() ?? false,
  }) });
  if (!editor) return <p>Opening your document…</p>;
  return <section className="resume-word-editor" aria-label="Resume document editor">
    <div className="resume-document-toolbar" role="toolbar" aria-label="Resume formatting">
      <select aria-label="Document zoom" value={fitWidth ? 'fit' : 'actual'} onChange={(event) => setFitWidth(event.target.value === 'fit')}><option value="fit">Fit width</option><option value="actual">100%</option></select>
      <button type="button" disabled={disabled || !format?.undo} onMouseDown={(event) => event.preventDefault()} onClick={() => editor.chain().focus().undo().run()} title="Undo (Ctrl+Z)">↶ Undo</button>
      <button type="button" disabled={disabled || !format?.redo} onMouseDown={(event) => event.preventDefault()} onClick={() => editor.chain().focus().redo().run()} title="Redo (Ctrl+Shift+Z)">↷ Redo</button>
      <label><span className="sr-only">Text style</span><select aria-label="Text style" disabled={disabled} value={format?.heading || 0} onChange={(event) => { const level = Number(event.target.value); if (level) editor.chain().focus().setHeading({ level: level as 1 | 2 | 3 }).run(); else editor.chain().focus().setParagraph().run(); }}><option value={0}>Normal text</option><option value={1}>Name / title</option><option value={2}>Section heading</option><option value={3}>Subheading</option></select></label>
      <select aria-label="Font" disabled={disabled} value={format?.family} onChange={(event) => editor.chain().focus().setFontFamily(event.target.value).run()}><option value="ApplyAI Sans">Arial</option><option>Times New Roman</option><option>Courier New</option></select>
      <select aria-label="Font size" disabled={disabled} value={format?.size} onChange={(event) => editor.chain().focus().setFontSize(event.target.value).run()}>{['8', '9', '10', '10.5', '11', '12', '14', '16', '18', '22', '26'].map((size) => <option key={size} value={`${size}pt`}>{size}</option>)}</select>
      <button type="button" aria-label="Bold" aria-pressed={format?.bold} disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={() => editor.chain().focus().toggleBold().run()}><b>B</b></button>
      <button type="button" aria-label="Italic" aria-pressed={format?.italic} disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={() => editor.chain().focus().toggleItalic().run()}><i>I</i></button>
      <button type="button" aria-label="Underline" aria-pressed={format?.underline} disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={() => editor.chain().focus().toggleUnderline().run()}><u>U</u></button>
      <button type="button" aria-label="Bulleted list" aria-pressed={format?.bullet} disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={() => editor.chain().focus().toggleBulletList().run()}>• List</button>
      <button type="button" aria-label="Numbered list" aria-pressed={format?.ordered} disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={() => editor.chain().focus().toggleOrderedList().run()}>1. List</button>
      {(['left', 'center', 'right', 'justify'] as const).map((alignment) => <button type="button" key={alignment} aria-label={`Align ${alignment}`} disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={() => editor.chain().focus().setTextAlign(alignment).run()}>{alignment[0].toUpperCase() + alignment.slice(1)}</button>)}
      <select aria-label="Line spacing" value={format?.lineHeight} disabled={disabled} onChange={(event) => editor.chain().focus().updateAttributes('paragraph', { lineHeight: event.target.value }).updateAttributes('heading', { lineHeight: event.target.value }).run()}><option value="1.15">Spacing 1.15</option><option value="1.35">Spacing 1.35</option><option value="1.5">Spacing 1.5</option><option value="1.8">Spacing 1.8</option></select>
    </div>
    <div ref={viewport} className="resume-paper-viewport"><EditorContent editor={editor} /></div>
  </section>;
}
