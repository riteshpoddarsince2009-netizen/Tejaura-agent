import type {
  ObservationStatus,
  OwnerProfile,
  OwnerRuleVersion,
  OwnerRulesState,
  PersonalizationObservation,
} from './personalization-types.ts';

export interface PersonalizationStore {
  close(): void;
  getProfile(ownerId: string): OwnerProfile | null;
  saveProfile(profile: OwnerProfile): OwnerProfile;
  listObservations(ownerId: string, status?: ObservationStatus): PersonalizationObservation[];
  getObservation(ownerId: string, observationId: string): PersonalizationObservation | null;
  insertObservation(observation: PersonalizationObservation): PersonalizationObservation;
  updateObservation(observation: PersonalizationObservation): PersonalizationObservation;
  getRules(ownerId: string): OwnerRulesState | null;
  saveRules(state: OwnerRulesState, source: string): OwnerRulesState;
  listRuleVersions(ownerId: string, limit?: number): OwnerRuleVersion[];
}
