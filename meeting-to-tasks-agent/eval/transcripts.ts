export interface ExpectedAction {
  /** Lowercase substring the produced task text must contain. */
  includes: string;
  owner: string;
  due?: string;
}

export interface EvalCase {
  name: string;
  meetingDate: string;
  transcript: string;
  expectedActions: ExpectedAction[];
  expectedDecisions: string[];
  /** Lowercase substrings that must land in the review queue, not tasks. */
  expectedReview: string[];
}

export const EVAL_CASES: EvalCase[] = [
  {
    name: 'daily standup',
    meetingDate: '2026-12-09',
    transcript: `Ana Ruiz: Quick standup, blockers first.
Ben Cole: The export job timed out again overnight.
Ana Ruiz: I'll add a timeout alert for the export job by tomorrow.
Cara Diaz: I'll update the onboarding checklist by Friday.
Ana Ruiz: Ben to rerun the failed export by 2026-12-12.
Ana Ruiz: We decided to pause the beta rollout until exports are stable.
Cara Diaz: The docs link in the app points to the old guide.
Ana Ruiz: Cara, can you fix the docs link by Friday?`,
    expectedActions: [
      { includes: 'timeout alert', owner: 'Ana Ruiz', due: '2026-12-10' },
      { includes: 'onboarding checklist', owner: 'Cara Diaz', due: '2026-12-11' },
      { includes: 'rerun the failed export', owner: 'Ben Cole', due: '2026-12-12' },
      { includes: 'docs link', owner: 'Cara Diaz', due: '2026-12-11' },
    ],
    expectedDecisions: ['pause the beta rollout'],
    expectedReview: [],
  },
  {
    name: 'release planning',
    meetingDate: '2026-12-07',
    transcript: `Dan Osei: Planning for the spring release.
Erin Fox: We agreed to ship the reporting module in two phases.
Dan Osei: Erin to draft the phase one scope by 2026-12-18.
Fay Lin: I'll book the user interviews by next Monday.
Dan Osei: Decision: the API freeze starts on the first of March.
Erin Fox: Fay will prepare the interview guide by Friday.
Dan Osei: I'll circulate the release calendar tomorrow.`,
    expectedActions: [
      { includes: 'phase one scope', owner: 'Erin Fox', due: '2026-12-18' },
      { includes: 'book the user interviews', owner: 'Fay Lin', due: '2026-12-14' },
      { includes: 'interview guide', owner: 'Fay Lin', due: '2026-12-11' },
      { includes: 'release calendar', owner: 'Dan Osei', due: '2026-12-08' },
    ],
    expectedDecisions: ['ship the reporting module', 'api freeze'],
    expectedReview: [],
  },
  {
    name: 'client call',
    meetingDate: '2026-12-08',
    transcript: `Gina Park: Thanks for joining, Hugo.
Hugo Reed: The reports need to go out earlier in the month.
Gina Park: We decided to move the monthly report to the third business day.
Ivy Moss: I'll rebuild the report template by Friday.
Gina Park: Hugo, can you confirm the new report recipients by tomorrow?
Hugo Reed: I'll send the recipient list by tomorrow.
Gina Park: Ivy to schedule the follow-up call by next week.`,
    expectedActions: [
      { includes: 'report template', owner: 'Ivy Moss', due: '2026-12-11' },
      { includes: 'report recipients', owner: 'Hugo Reed', due: '2026-12-09' },
      { includes: 'recipient list', owner: 'Hugo Reed', due: '2026-12-09' },
      { includes: 'follow-up call', owner: 'Ivy Moss', due: '2026-12-15' },
    ],
    expectedDecisions: ['monthly report'],
    expectedReview: [],
  },
  {
    name: 'messy transcript with ambiguous owners',
    meetingDate: '2026-12-10',
    transcript: `Sam Ortiz: We need to sort the release notes mess.
Alex Chen: Alex to merge the release notes branches by Friday.
Alex Rivera: I'll review the merged notes by Monday.
Sam Ortiz: Someone should email the beta group about the delay.
Alex Chen: We decided to delay the release by one week.
Sam Ortiz: Sam will update the status page by tomorrow.`,
    expectedActions: [
      { includes: 'review the merged notes', owner: 'Alex Rivera', due: '2026-12-14' },
      { includes: 'status page', owner: 'Sam Ortiz', due: '2026-12-11' },
    ],
    expectedDecisions: ['delay the release'],
    expectedReview: ['merge the release notes', 'email the beta group'],
  },
  {
    name: 'status meeting with no action items',
    meetingDate: '2026-12-11',
    transcript: `Jo Kim: Traffic held steady this week.
Kit Rao: The new banner test is still running.
Jo Kim: Support volume was flat compared to last week.
Kit Rao: The webinar recording is posted on the site.`,
    expectedActions: [],
    expectedDecisions: [],
    expectedReview: [],
  },
  {
    name: 'relative dates',
    meetingDate: '2026-12-09',
    transcript: `Lee Park: I'll send the contract draft tomorrow.
Mia Chen: I'll review the budget in 3 days.
Lee Park: Mia to book the venue by next Monday.
Mia Chen: We need to confirm the catering headcount.
Lee Park: I'll file the permits by 2026-12-20.`,
    expectedActions: [
      { includes: 'contract draft', owner: 'Lee Park', due: '2026-12-10' },
      { includes: 'review the budget', owner: 'Mia Chen', due: '2026-12-12' },
      { includes: 'book the venue', owner: 'Mia Chen', due: '2026-12-21' },
      { includes: 'file the permits', owner: 'Lee Park', due: '2026-12-20' },
    ],
    expectedDecisions: [],
    expectedReview: ['catering headcount'],
  },
];
