import {
  ARTISAN_DESK,
  STAFF,
  type Agreement,
  type Applicant,
  type ArtisanSummary,
  type ContractResolver,
  type PayoutRate,
  type PayoutRateTerms,
} from '@kalakar/contracts';
import type { AdminInput } from '@kalakar/contracts/admin';
import { fromWire, toWire, type Money } from '@kalakar/money';
import { Personal } from '@kalakar/privacy';
import { operation, staffCaller, type Route } from './operation.js';

// Artisans (checklist 1.74): the console's side of SVC-02, in its wire forms.
type Terms = AdminInput<'recordPayoutRate'>['terms'];

const iso = (instant: Date): string => instant.toISOString();
const isoOrNull = (instant: Date | null): string | null => (instant === null ? null : iso(instant));
const paise = (money: Money) => toWire(money) as { minor: string; currency: 'INR' };

function terms(wire: Terms): PayoutRateTerms {
  return {
    ...wire,
    rate: fromWire(wire.rate),
    traderBenchmark: wire.traderBenchmark === null ? null : fromWire(wire.traderBenchmark),
  };
}

function rateOut(rate: PayoutRate) {
  return {
    artisan: rate.artisan,
    craft: rate.craft,
    rateId: rate.rateId,
    rate: paise(rate.rate),
    traderBenchmark: rate.traderBenchmark === null ? null : paise(rate.traderBenchmark),
    agreementId: rate.agreementId,
    effectiveFrom: rate.effectiveFrom,
    effectiveTo: rate.effectiveTo,
    reasonCode: rate.reasonCode,
    sequence: rate.sequence,
    changeKind: rate.changeKind,
    approvedBy: rate.approvedBy,
  };
}

const applicantOut = (applicant: Applicant) => ({
  applicantId: applicant.applicantId,
  clusterId: applicant.clusterId,
  craft: applicant.craft,
  state: applicant.state,
  registeredAt: iso(applicant.registeredAt),
  visitedAt: isoOrNull(applicant.visitedAt),
});

const summaryOut = (artisan: ArtisanSummary) => ({
  artisan: artisan.artisan,
  status: artisan.status,
  statusReasonCode: artisan.statusReasonCode,
  primaryCraft: artisan.primaryCraft,
  verifiedAt: iso(artisan.verifiedAt),
});

// What an agreement is, without where its scan is kept.
const agreementOut = (agreement: Agreement) => ({
  agreementId: agreement.agreementId,
  version: agreement.version,
  templateVersion: agreement.templateVersion,
  locale: agreement.locale,
  documentHash: agreement.documentHash,
  signedForm: agreement.signedForm,
  explainedVerbally: agreement.explainedVerbally,
  copiesLeftWithArtisan: agreement.copiesLeftWithArtisan,
  status: agreement.status,
  signedAt: iso(agreement.signedAt),
});

export function artisanRoutes(contracts: ContractResolver): Route[] {
  const desk = () => contracts.resolve(ARTISAN_DESK);
  return [
    operation('registrationSwitch', async (_input, _request, caller) => ({
      body: await desk().registrationSwitch(staffCaller(caller)),
    })),
    operation('setRegistrationSwitch', async ({ code, ...input }, _request, caller) => {
      const staff = staffCaller(caller);
      // Require a fresh code for this one change, even with an elevated session.
      const { elevatedUntil } = await contracts
        .resolve(STAFF)
        .stepUp(staff, { code, permission: 'system.flags.edit' });
      return {
        body: {
          result: await desk().setRegistrationSwitch(staff, input),
          elevatedUntil: elevatedUntil.toISOString(),
        },
      };
    }),
    operation('artisanClusters', async (_input, _request, caller) => ({
      body: [...(await desk().listClusters(staffCaller(caller)))],
    })),
    operation('artisanApplicants', async ({ clusterId }, _request, caller) => ({
      body: (await desk().listApplicants(staffCaller(caller), clusterId)).map((entry) => ({
        ...applicantOut(entry),
        visitedByCaller: entry.visitedByCaller,
      })),
    })),
    // Field intake at the visit, online (decision 0043). The values go straight on to SVC-02.
    operation('captureApplicant', async (input, _request, caller) => ({
      body: applicantOut(
        await desk().captureFieldApplicant(staffCaller(caller), {
          applicantId: input.applicantId,
          clusterId: input.clusterId,
          craft: input.craft,
          fullName: Personal.of(input.fullName),
          phone: Personal.of(input.phone),
          visitedAt: new Date(input.visitedAt),
          workObserved: input.workObserved,
        }),
      ),
    })),
    // Field intake with no signal (1.76): the kit, and each sealed entry passed on unopened.
    operation('fieldKit', async ({ clusterId }, _request, caller) => {
      const kit = await desk().fieldKit(staffCaller(caller), clusterId);
      return { body: { ...kit, issuedAt: iso(kit.issuedAt), expiresAt: iso(kit.expiresAt) } };
    }),
    operation('captureSealedApplicant', async (sealed, _request, caller) => ({
      body: applicantOut(await desk().captureSealedApplicant(staffCaller(caller), sealed)),
    })),
    operation('approveApplicant', async (input, _request, caller) => ({
      body: { artisan: await desk().approveApplicant(staffCaller(caller), input) },
    })),
    operation('rejectApplicant', async (input, _request, caller) => {
      await desk().rejectApplicant(staffCaller(caller), input);
      return { body: null };
    }),
    // One person's name and phone, one at a time, when asked (decision 0042).
    operation('applicantContact', async ({ applicantId }, _request, caller) => {
      const contact = await desk().applicantContact(staffCaller(caller), applicantId);
      return {
        body: {
          fullName: contact.fullName?.reveal() ?? null,
          phone: contact.phone?.reveal() ?? null,
        },
      };
    }),
    operation('artisanContact', async ({ artisan }, _request, caller) => {
      const contact = await desk().artisanContact(staffCaller(caller), artisan);
      return {
        body: {
          fullName: contact.fullName?.reveal() ?? null,
          phone: contact.phone?.reveal() ?? null,
        },
      };
    }),
    operation('artisans', async ({ clusterId }, _request, caller) => ({
      body: (await desk().listArtisans(staffCaller(caller), clusterId)).map(summaryOut),
    })),
    operation('artisan', async ({ artisan }, _request, caller) => {
      const view = await desk().viewArtisan(staffCaller(caller), artisan);
      return {
        body: { ...summaryOut(view), clusterId: view.clusterId, publicProfile: view.publicProfile },
      };
    }),
    operation('artisanCrafts', async ({ artisan }, _request, caller) => ({
      body: (await desk().listCrafts(staffCaller(caller), artisan)).map((craft) => ({
        ...craft,
        retiredAt: isoOrNull(craft.retiredAt),
      })),
    })),
    operation('setArtisanCraft', async (input, _request, caller) => {
      const craft = await desk().setCraft(staffCaller(caller), input);
      return { body: { ...craft, retiredAt: isoOrNull(craft.retiredAt) } };
    }),
    operation('artisanAgreements', async ({ artisan }, _request, caller) => ({
      body: (await desk().listAgreements(staffCaller(caller), artisan)).map(agreementOut),
    })),
    // A signed agreement: its scan goes straight to Artisan's own bucket (decision 0044).
    operation('prepareAgreementScan', async (input, _request, caller) => {
      const ticket = await desk().prepareAgreementScan(staffCaller(caller), input);
      return { body: { uploadUrl: ticket.uploadUrl, expiresAt: iso(ticket.expiresAt) } };
    }),
    operation('recordAgreement', async (input, _request, caller) => ({
      body: agreementOut(
        await desk().recordAgreement(staffCaller(caller), {
          ...input,
          signedAt: new Date(input.signedAt),
        }),
      ),
    })),
    operation('openAgreementScan', async (input, _request, caller) => {
      const link = await desk().openAgreementScan(staffCaller(caller), input);
      return { body: { url: link.url, expiresAt: iso(link.expiresAt) } };
    }),
    operation('artisanConsents', async ({ artisan }, _request, caller) => ({
      body: (await desk().listConsentReferences(staffCaller(caller), artisan)).map((consent) => ({
        purpose: consent.purpose,
        decision: consent.decision,
        noticeVersion: consent.noticeVersion,
        consentSeq: consent.consentSeq,
        decidedAt: iso(consent.decidedAt),
      })),
    })),
    operation('recordArtisanConsent', async (input, _request, caller) => {
      const { evidenceRef, reasonCode, occurredAt } = input;
      // What was not given is left out, not sent as nothing.
      const state = await desk().recordConsent(staffCaller(caller), {
        artisan: input.artisan,
        purpose: input.purpose,
        decision: input.decision,
        locale: input.locale,
        channel: input.channel,
        ...(evidenceRef === undefined ? {} : { evidenceRef }),
        ...(reasonCode === undefined ? {} : { reasonCode }),
        ...(occurredAt === undefined ? {} : { occurredAt: new Date(occurredAt) }),
      });
      return {
        body: {
          decision: state.decision,
          noticeVersion: state.noticeVersion,
          consentSeq: state.consentSeq,
        },
      };
    }),
    operation('setArtisanStatus', async (input, _request, caller) => {
      await desk().setStatus(staffCaller(caller), input);
      return { body: null };
    }),
    operation('setArtisanProfile', async ({ artisan, ...profile }, _request, caller) => {
      await desk().setPublicProfile(staffCaller(caller), artisan, profile);
      return { body: null };
    }),
    operation('payoutRates', async (input, _request, caller) => ({
      body: (await desk().listPayoutRates(staffCaller(caller), input)).map(rateOut),
    })),
    operation('recordPayoutRate', async ({ terms: wire, approvalId }, _request, caller) => ({
      body: rateOut(await desk().recordPayoutRate(staffCaller(caller), terms(wire), approvalId)),
    })),
    operation('requestPayoutDecrease', async ({ terms: wire, justification }, _request, caller) => {
      const ticket = await desk().requestPayoutDecrease(
        staffCaller(caller),
        terms(wire),
        justification,
      );
      return { body: { requestId: ticket.requestId, expiresAt: iso(ticket.expiresAt) } };
    }),
  ];
}
