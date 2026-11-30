import { useEffect, useRef } from 'react';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { Extension } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TextStyleKit } from '@tiptap/extension-text-style';
import TextAlign from '@tiptap/extension-text-align';
import { documentTargets, type ResumeDocument, type ResumeTextTarget } from './resumeDocument';
import { exportResumeDocumentPdf } from './resumeDocumentPdf';
import type { ResumePdf } from './resumePdf';

export interface ResumeDocumentHandle { exportPdf: (name: string) => Promise<ResumePdf>; undo: () => void; }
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
