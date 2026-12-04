import { MediaError } from './errors.js';

export const GATE_NAMES = ['resolution', 'blur', 'background', 'colour_cast', 'aspect'] as const;
export type GateName = (typeof GATE_NAMES)[number];

/** DM-15 §06: each gate's direction and the one reason that names its failure. */
const GATES: Readonly<Record<GateName, { readonly at: 'least' | 'most'; readonly code: string }>> =
  {
    resolution: { at: 'least', code: 'MEDIA.RESOLUTION_BELOW_FLOOR' },
    blur: { at: 'least', code: 'MEDIA.BLURRED' },
    background: { at: 'least', code: 'MEDIA.BACKGROUND_INCONSISTENT' },
    colour_cast: { at: 'most', code: 'MEDIA.COLOUR_CAST' },
    aspect: { at: 'most', code: 'MEDIA.ASPECT_RATIO_OUT_OF_RANGE' },
  };

/** DM-15 §06: the usages a buyer sees, and the gates that judge each. Internal ones have none. */
export const USAGE_GATES = {
  piece_primary: ['resolution', 'blur', 'background', 'colour_cast', 'aspect'],
  work_in_progress: ['resolution', 'blur'],
  banner: ['resolution', 'blur', 'aspect'],
  artisan_portrait: ['resolution', 'blur'],
} as const satisfies Readonly<Record<string, readonly GateName[]>>;
export type PublicUsage = keyof typeof USAGE_GATES;

export function isPublic(usage: string): usage is PublicUsage {
  return Object.hasOwn(USAGE_GATES, usage);
}

/**
 * The detectors this build has, by the version a rule names. The resolution floor is measured on
 * the master's short edge (decision 0031). The other four gates have no detector yet, so a rule may
 * not configure them: they go to a person (DM-15 §04, "gates degrade to review").
 */
const DETECTORS: Readonly<
  Partial<Record<GateName, Readonly<Record<string, (size: Size) => number>>>>
> = {
  resolution: { 'resolution.short_edge.v1': ({ width, height }) => Math.min(width, height) },
};

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface GateRule {
  readonly threshold: number;
  readonly detector_version: string;
}

export type GateResult =
  | {
      gate: GateName;
      outcome: 'passed';
      measured: number;
      threshold: number;
      detector_version: string;
    }
  | {
      gate: GateName;
      outcome: 'failed';
      measured: number;
      threshold: number;
      detector_version: string;
      reason_code: string;
    }
  | { gate: GateName; outcome: 'not_configured'; detector_version: 'none' };

export function hasDetector(gate: GateName, detectorVersion: string): boolean {
  return DETECTORS[gate]?.[detectorVersion] !== undefined;
}

/** One result per gate of the usage, under the version the upload pinned (DM-15 I08). */
export function judge(
  usage: PublicUsage,
  gates: Readonly<Partial<Record<GateName, GateRule>>>,
  master: Size,
): GateResult[] {
  return USAGE_GATES[usage].map((gate): GateResult => {
    const rule = gates[gate];
    if (rule === undefined) return { gate, outcome: 'not_configured', detector_version: 'none' };
    const detector = DETECTORS[gate]?.[rule.detector_version];
    if (detector === undefined) throw new MediaError('MEDIA.UNKNOWN_DETECTOR');
    const measured = detector(master);
    const { threshold, detector_version } = rule;
    const { at, code } = GATES[gate];
    const passed = at === 'least' ? measured >= threshold : measured <= threshold;
    return passed
      ? { gate, outcome: 'passed', measured, threshold, detector_version }
      : { gate, outcome: 'failed', measured, threshold, detector_version, reason_code: code };
  });
}
