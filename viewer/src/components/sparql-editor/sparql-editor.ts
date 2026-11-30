import { basicSetup } from "codemirror";
import { indentWithTab } from "@codemirror/commands";
import {
  indentUnit,
  HighlightStyle,
  syntaxHighlighting,
  syntaxTree,
} from "@codemirror/language";
import { linter, lintGutter, type Diagnostic } from "@codemirror/lint";
import { EditorState, type Text } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { sparql } from "codemirror-lang-sparql";
import {
  validateSparqlSyntax,
  type SparqlSyntaxIssue,
} from "../../lib/sparql/sparql-validation.js";

const sparqlHighlightStyle = HighlightStyle.define([
  { tag: tags.comment, color: "var(--text-subtle)", fontStyle: "italic" },
  {
    tag: [tags.keyword, tags.controlKeyword],
    color: "var(--accent-red-text)",
    fontWeight: "600",
  },
  {
    tag: [tags.variableName, tags.definition(tags.variableName)],
    color: "var(--accent-green-text)",
  },
  {
    tag: [tags.string, tags.special(tags.string)],
    color: "var(--accent-yellow-text)",
  },
  { tag: [tags.url, tags.link], color: "var(--accent-blue-text)" },
  { tag: [tags.number, tags.bool, tags.atom], color: "var(--accent-blue)" },
  {
    tag: [tags.typeName, tags.className, tags.propertyName],
    color: "var(--accent-blue-text)",
  },
  {
    tag: [tags.operator, tags.punctuation, tags.bracket],
    color: "var(--text-muted)",
  },
  {
    tag: tags.invalid,
    color: "var(--danger-text)",
    textDecoration: "underline wavy var(--danger)",
  },
]);

const sparqlEditorTheme = EditorView.theme({
  "&": {
    height: "100%",
    color: "var(--text)",
    backgroundColor: "var(--surface)",
    fontSize: "12px",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "var(--mono, ui-monospace, SFMono-Regular, Menlo, monospace)",
    lineHeight: "1.7",
    overflow: "auto",
  },
  ".cm-content": {
    minHeight: "100%",
    padding: "18px 20px 28px 0",
    caretColor: "var(--accent-red)",
  },
  ".cm-line": { paddingLeft: "16px" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--accent-red)" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection":
    {
      backgroundColor: "var(--accent-blue-soft) !important",
    },
  ".cm-activeLine": { backgroundColor: "var(--control)" },
  ".cm-gutters": {
    color: "var(--text-subtle)",
    backgroundColor: "var(--bg)",
    borderRight: "1px solid var(--line)",
  },
  ".cm-lineNumbers .cm-gutterElement": {
    minWidth: "43px",
    padding: "0 10px 0 6px",
  },
  ".cm-activeLineGutter": {
    color: "var(--accent-red-text)",
    backgroundColor: "var(--control)",
  },
  ".cm-foldGutter .cm-gutterElement": { padding: "0 5px" },
  ".cm-panels": { color: "var(--text)", backgroundColor: "var(--bg)" },
  ".cm-panels.cm-panels-top": { borderBottom: "1px solid var(--line)" },
  ".cm-panels.cm-panels-bottom": { borderTop: "1px solid var(--line)" },
  ".cm-searchMatch": {
    backgroundColor: "var(--accent-yellow-soft)",
    outline: "1px solid var(--accent-yellow)",
  },
  ".cm-searchMatch.cm-searchMatch-selected": {
    backgroundColor: "var(--accent-red-soft)",
  },
  ".cm-tooltip": {
    color: "var(--text)",
    backgroundColor: "var(--surface-raised)",
    border: "1px solid var(--line-strong)",
  },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
    backgroundColor: "var(--accent-blue)",
    color: "var(--text-on-accent)",
  },
  ".cm-lintRange-error": {
    backgroundImage: "none",
    textDecoration: "underline wavy var(--danger)",
    textDecorationThickness: "1.5px",
    textUnderlineOffset: "3px",
  },
  ".cm-lintPoint-error::after": { borderBottomColor: "var(--danger)" },
  ".cm-diagnostic-error": { borderLeftColor: "var(--danger)" },
  ".cm-tooltip-lint": { maxWidth: "min(620px, 80vw)" },
});

function diagnosticRange(
  doc: Text,
  state: EditorState,
  issue: SparqlSyntaxIssue,
) {
  if (issue.offset !== undefined && Number.isFinite(issue.offset)) {
    const from = Math.max(0, Math.min(doc.length, issue.offset));
    return {
      from,
      to: Math.min(doc.length, from + Math.max(1, issue.found?.length ?? 1)),
    };
  }

  let fallback: { from: number; to: number } | undefined;
  let matching: { from: number; to: number } | undefined;
  syntaxTree(state).iterate({
    enter(node) {
      if (!node.type.isError) return;
      fallback ??= { from: node.from, to: node.to };
      if (issue.found && doc.sliceString(node.from, node.to) === issue.found) {
        matching ??= { from: node.from, to: node.to };
      }
    },
  });
  return matching ?? fallback ?? { from: doc.length, to: doc.length };
}

function sparqlLinter(view: EditorView): Diagnostic[] {
  const issue = validateSparqlSyntax(view.state.doc.toString());
  if (!issue) return [];
  return [
    {
      ...diagnosticRange(view.state.doc, view.state, issue),
      severity: "error",
      source: "SPARQL 1.2",
      message: issue.message,
    },
  ];
}

export type SparqlEditorOptions = {
  /** Wraps long lines instead of a horizontal scroll. The default is false. */
  lineWrapping?: boolean;
};

export class SparqlEditor {
  readonly view: EditorView;

  constructor(parent: HTMLElement, options: SparqlEditorOptions = {}) {
    this.view = new EditorView({
      parent,
      state: EditorState.create({
        extensions: [
          basicSetup,
          keymap.of([indentWithTab]),
          EditorState.tabSize.of(2),
          indentUnit.of("  "),
          EditorView.contentAttributes.of({
            "aria-label": "SPARQL query",
            "aria-multiline": "true",
            autocapitalize: "off",
            autocomplete: "off",
            spellcheck: "false",
          }),
          sparql(),
          syntaxHighlighting(sparqlHighlightStyle),
          linter(sparqlLinter, { delay: 350 }),
          lintGutter(),
          sparqlEditorTheme,
          options.lineWrapping ? EditorView.lineWrapping : [],
        ],
      }),
    });
  }

  get value() {
    return this.view.state.doc.toString();
  }

  set value(value: string) {
    this.view.dispatch({
      changes: { from: 0, to: this.view.state.doc.length, insert: value },
      selection: { anchor: 0 },
      scrollIntoView: true,
    });
  }

  focus() {
    this.view.focus();
  }
}
