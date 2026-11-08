/**
 * Static, original claim-help guidance per policy type. General orientation only: it is not legal or insurer advice,
 * it quotes no insurer-specific timelines or amounts, and the policy wording always prevails.
 */
export interface ClaimGuide {
  type: string;
  title: string;
  before: string[];
  steps: string[];
  documents: string[];
  tips: string[];
}

const COMMON_TIPS = [
  'Read your policy wording and schedule: exclusions, waiting periods and sub-limits decide what is payable.',
  'Keep copies (photos or PDFs) of everything you send, and note the date and reference number of every call.',
  'If a claim is rejected or delayed, ask for the reason in writing and escalate to the insurer’s grievance officer. If that does not resolve it, the Insurance Ombudsman and IRDAI’s complaint channel are the next steps.',
];

export const CLAIM_GUIDES: Record<string, ClaimGuide> = {
  HEALTH: {
    type: 'HEALTH',
    title: 'Health insurance claim',
    before: [
      'Check whether the hospital is on your insurer’s network list; network hospitals can usually arrange cashless treatment, others need a reimbursement claim.',
      'For planned treatment, ask your insurer for pre-authorisation before admission.',
    ],
    steps: [
      'Inform the insurer (or its health administrator) about the admission as early as you can; emergencies are normally intimated within the period your policy states.',
      'For cashless: hand your health card and ID to the hospital help desk and let them send the pre-authorisation request.',
      'For reimbursement: pay the hospital, collect every original bill and report, and submit the claim form with the documents within the time limit in your policy.',
      'Answer any query from the insurer promptly; missing documents are the most common cause of delay.',
    ],
    documents: [
      'Claim form (signed)',
      'Policy number and health card',
      'Photo ID',
      'Discharge summary and doctor’s prescription',
      'Itemised hospital bills and payment receipts',
      'Investigation and diagnostic reports',
    ],
    tips: COMMON_TIPS,
  },
  TERM_LIFE: {
    type: 'TERM_LIFE',
    title: 'Term life insurance claim (for nominees)',
    before: [
      'Make sure your nominee knows the policy exists, the insurer’s name and where the documents are kept.',
      'Keep nominee and contact details in the policy up to date.',
    ],
    steps: [
      'The nominee or legal heir informs the insurer of the death as soon as practical and asks for the claim intimation form.',
      'Submit the claim form with the death certificate and the other documents the insurer lists.',
      'Respond to any requirement raised by the claims team; they may ask for medical or hospital records.',
      'The insurer communicates its decision in writing; ask for the reasons if the claim is declined.',
    ],
    documents: [
      'Original policy document or policy number',
      'Death certificate',
      'Claimant’s ID, address proof and bank details',
      'Nominee’s relationship proof',
      'Medical or hospital records and, where applicable, police or post-mortem reports',
    ],
    tips: [
      'Accurate disclosure at the time of buying the policy matters; a claim can be questioned if material facts were hidden.',
      ...COMMON_TIPS,
    ],
  },
  LIFE_SAVINGS: {
    type: 'LIFE_SAVINGS',
    title: 'Life savings or endowment policy: maturity and death claims',
    before: [
      'Note the maturity date and the premium-paying dates; a lapsed policy can change what is payable.',
    ],
    steps: [
      'Maturity: the insurer normally sends a discharge form before the date; sign it, attach your bank proof and return it.',
      'Death claim: the nominee follows the same process as for a term policy, with the policy bond and death certificate.',
      'Surrender or loan against the policy: request the current value in writing and compare it with the benefit of staying invested.',
    ],
    documents: [
      'Policy bond or policy number',
      'Signed discharge form (maturity)',
      'ID and address proof',
      'Cancelled cheque or bank statement page showing your name',
    ],
    tips: COMMON_TIPS,
  },
  MOTOR_CAR: {
    type: 'MOTOR_CAR',
    title: 'Car insurance claim',
    before: [
      'Keep the policy copy, RC and driving licence accessible in your phone.',
      'Know whether your policy is comprehensive or third-party only; own-damage claims need the comprehensive cover.',
    ],
    steps: [
      'Make sure everyone is safe and do not move the vehicle unnecessarily after a serious accident.',
      'Take photographs of the damage, the location and the other vehicle’s number plate.',
      'File an FIR for theft, major accidents or third-party injury or property damage.',
      'Intimate the insurer immediately and follow the instructions for a surveyor inspection.',
      'Get the car repaired at a network garage for cashless settlement, or keep all bills for reimbursement.',
    ],
    documents: [
      'Claim form',
      'Policy copy and registration certificate (RC)',
      'Driving licence of the person driving',
      'FIR copy where applicable',
      'Repair estimate, invoices and payment receipts',
      'Photographs of the damage',
    ],
    tips: [
      'Do not start major repairs before the surveyor has seen the vehicle unless the insurer allows it.',
      'Add-ons (such as zero depreciation) matter only if they are listed in your policy schedule.',
      ...COMMON_TIPS,
    ],
  },
  MOTOR_TWO_WHEELER: {
    type: 'MOTOR_TWO_WHEELER',
    title: 'Two-wheeler insurance claim',
    before: ['Keep the policy copy, RC and driving licence accessible in your phone.'],
    steps: [
      'Take photographs of the damage and the place of the incident.',
      'File an FIR for theft, major accidents or third-party injury or property damage.',
      'Intimate the insurer without delay and follow their instructions for inspection.',
      'Repair at a network garage for cashless settlement, or keep all bills for reimbursement.',
    ],
    documents: [
      'Claim form',
      'Policy copy and registration certificate (RC)',
      'Driving licence',
      'FIR copy where applicable',
      'Repair estimate, invoices and payment receipts',
      'Photographs of the damage',
    ],
    tips: COMMON_TIPS,
  },
  TRAVEL: {
    type: 'TRAVEL',
    title: 'Travel insurance claim',
    before: [
      'Save the insurer’s emergency assistance number offline before you travel.',
      'Check what is covered: medical emergency, baggage loss, trip delay or cancellation each have their own conditions.',
    ],
    steps: [
      'Contact the insurer’s assistance line as soon as the event happens, especially for medical treatment abroad.',
      'Collect proof at the time: medical reports, airline or hotel certificates of delay, police or property-irregularity reports for loss.',
      'Submit the claim form with the proofs after returning, within the time limit in the policy.',
    ],
    documents: [
      'Policy and travel tickets, passport pages and visa',
      'Medical reports and bills, or airline delay and baggage certificates',
      'Police report for theft',
      'Claim form and bank details',
    ],
    tips: COMMON_TIPS,
  },
  HOME: {
    type: 'HOME',
    title: 'Home insurance claim',
    before: ['Keep a dated photo or video record of valuables and the property.'],
    steps: [
      'Secure the property and prevent further damage where it is safe to do so.',
      'Photograph the damage before repairs or clean-up.',
      'Report fire, burglary or malicious damage to the police and obtain a copy of the report.',
      'Intimate the insurer promptly and allow the surveyor to assess the loss.',
    ],
    documents: [
      'Claim form and policy copy',
      'Photographs or video of the damage',
      'Police or fire brigade report where applicable',
      'Repair estimates, purchase bills for lost items',
    ],
    tips: COMMON_TIPS,
  },
  PERSONAL_ACCIDENT: {
    type: 'PERSONAL_ACCIDENT',
    title: 'Personal accident cover claim',
    before: ['Check which benefits your plan lists: accidental death, disability, hospital cash.'],
    steps: [
      'Inform the insurer about the accident promptly.',
      'Keep medical treatment records and, for serious accidents, the police report.',
      'For disability claims, the insurer may ask for a medical assessment before settlement.',
    ],
    documents: [
      'Claim form and policy copy',
      'Medical records and bills',
      'FIR or police report where applicable',
      'ID and bank details of the claimant',
    ],
    tips: COMMON_TIPS,
  },
  OTHER: {
    type: 'OTHER',
    title: 'Making an insurance claim',
    before: ['Find your policy schedule and note the insurer’s claims helpline.'],
    steps: [
      'Tell the insurer about the event as soon as you can and ask for the claim form.',
      'Collect the supporting documents the form lists and send them within the time limit.',
      'Follow up on the claim reference number until you have a written decision.',
    ],
    documents: ['Claim form', 'Policy copy', 'ID proof', 'Documents proving the loss'],
    tips: COMMON_TIPS,
  },
};

export const claimGuideFor = (type: string): ClaimGuide =>
  CLAIM_GUIDES[type] ?? CLAIM_GUIDES['OTHER']!;
