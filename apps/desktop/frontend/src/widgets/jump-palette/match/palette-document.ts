import {
  indexPaletteFields,
  type PaletteFieldSource,
  type PaletteEvidenceFieldSource as IndexedPaletteEvidenceFieldSource,
  type PaletteIndexedField,
} from "./indexed-field";
import type { MatchRange } from "./normalized-text";
import type {
  PaletteMatchQuality,
  PaletteResultQualityClass,
} from "./match-quality";

export type PaletteEvidenceUnit = {
  id: string;
  kind: string;

  text: string;
  accessibilityLabel: string;
};

export type PaletteEvidenceFieldSource = IndexedPaletteEvidenceFieldSource & {
  renderOffset: number;
};

export type PaletteCompositePair = {
  leftFieldId: string;
  rightFieldId: string;
};

export type PaletteDocument = {
  id: string;
  fields: readonly PaletteIndexedField[];
  compositePairs: readonly PaletteCompositePair[];
  evidenceUnits: ReadonlyMap<string, PaletteEvidenceUnit>;
  renderOffsetByFieldId: ReadonlyMap<string, number>;

  visibleFields: readonly PaletteIndexedField[];
  fieldById: ReadonlyMap<string, PaletteIndexedField>;
};

export type PaletteDocumentInput = {
  id: string;
  visibleFields: readonly (PaletteFieldSource | null | undefined)[];
  compositePairs?: readonly PaletteCompositePair[];
  evidence: readonly {
    unit: PaletteEvidenceUnit;
    fields: readonly (PaletteEvidenceFieldSource | null | undefined)[];
  }[];
};

export function buildPaletteDocument(
  input: PaletteDocumentInput,
): PaletteDocument {
  const evidenceSources: PaletteEvidenceFieldSource[] = [];
  const evidenceUnits = new Map<string, PaletteEvidenceUnit>();
  const renderOffsetByFieldId = new Map<string, number>();

  for (const entry of input.evidence) {
    const fields = entry.fields.filter(
      (field): field is PaletteEvidenceFieldSource =>
        Boolean(field?.text.trim()),
    );
    if (!fields.length) {
      continue;
    }

    if (evidenceUnits.has(entry.unit.id)) {
      continue;
    }
    evidenceUnits.set(entry.unit.id, entry.unit);
    for (const field of fields) {
      evidenceSources.push(field);
      if (!renderOffsetByFieldId.has(field.id)) {
        renderOffsetByFieldId.set(field.id, field.renderOffset);
      }
    }
  }

  const fields = indexPaletteFields([
    ...input.visibleFields,
    ...evidenceSources,
  ]);
  const visibleFields: PaletteIndexedField[] = [];
  const fieldById = new Map<string, PaletteIndexedField>();
  for (const field of fields) {
    fieldById.set(field.id, field);
    if (!field.evidenceId) {
      visibleFields.push(field);
    }
  }

  const fieldIds = new Set(fields.map((field) => field.id));
  return {
    id: input.id,
    fields,
    compositePairs: (input.compositePairs ?? []).filter(
      (pair) =>
        fieldIds.has(pair.leftFieldId) && fieldIds.has(pair.rightFieldId),
    ),
    evidenceUnits,
    renderOffsetByFieldId,
    visibleFields,
    fieldById,
  };
}

export type PaletteTokenAssignment = {
  tokenIndex: number;
  fieldId: string;
  quality: PaletteMatchQuality;
  ranges: readonly MatchRange[];
};

export type PaletteSupportingEvidence = {
  id: string;
  kind: string;
  text: string;
  ranges: readonly MatchRange[];
  accessibilityLabel: string;
};

export type PaletteDocumentRank = {
  destination: number;
  recovery: number;
  wordMatch: number;
  coverage: number;

  containerOnlyTokenCount: number;

  recoveryTokenCount: number;
  strength: number;

  placement: number;
};

export type PaletteDocumentMatch = {
  qualityClass: PaletteResultQualityClass;
  rank: PaletteDocumentRank;
  assignments: readonly PaletteTokenAssignment[];
  rangesByField: ReadonlyMap<string, readonly MatchRange[]>;
  supportingEvidence: readonly PaletteSupportingEvidence[];
};

const RANK_KEYS: readonly (keyof PaletteDocumentRank)[] = [
  "destination",
  "recovery",
  "wordMatch",
  "coverage",
  "containerOnlyTokenCount",
  "recoveryTokenCount",
  "strength",
  "placement",
];

const SEMANTIC_RANK_KEYS: readonly (keyof PaletteDocumentRank)[] = [
  "destination",
  "recovery",
  "wordMatch",
  "coverage",
  "containerOnlyTokenCount",
  "recoveryTokenCount",
  "strength",
];

function compareRankKeys(
  a: PaletteDocumentRank,
  b: PaletteDocumentRank,
  keys: readonly (keyof PaletteDocumentRank)[],
): number {
  for (const key of keys) {
    const difference = a[key] - b[key];
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
}

export function comparePaletteSemanticRank(
  a: PaletteDocumentRank,
  b: PaletteDocumentRank,
): number {
  return compareRankKeys(a, b, SEMANTIC_RANK_KEYS);
}

export function comparePaletteDocumentRank(
  a: PaletteDocumentRank,
  b: PaletteDocumentRank,
): number {
  return compareRankKeys(a, b, RANK_KEYS);
}
