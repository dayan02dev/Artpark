/**
 * The FIXED JD-generation prompt template (FIN.3). One canonical JD structure + ARTPARK's voice, so
 * every generated JD comes out consistent regardless of the HR prompt. The template is data (this
 * module) so it can be reviewed/tuned in one place and unit-tested without a live model.
 *
 * ARTPARK voice: an Indian deep-tech research park (robotics, AI, healthcare, aerospace) at IISc
 * Bangalore. Concise, concrete, mission-driven — not corporate filler. Bullets are short and
 * action-led. 4–6 "what you'll do" items. Indian context (Bangalore, INR, deep-tech ecosystem).
 *
 * The taxonomy (families + sub-families) is injected at call time so the model picks from the EXACT
 * allowed set; a mismatch is caught and re-prompted by the service, and left blank if it still fails.
 */
import type { WorkMode, JobType, ExperienceBand } from '@artpark/shared-types';

/** Enum code values the model must choose from (echoed in the prompt so it never invents one). */
export const WORK_MODES: readonly WorkMode[] = ['on_site', 'hybrid', 'remote_india'];
export const JOB_TYPES: readonly JobType[] = ['full_time', 'contract', 'internship', 'fellowship'];
export const EXPERIENCE_BANDS: readonly ExperienceBand[] = [
  'student_0_1',
  '2_4',
  '3_6',
  '5_9',
  '7_plus',
];

/**
 * Two few-shot examples drawn from the real seeded ARTPARK roles, showing the exact JSON shape + the
 * house voice. Kept short so they anchor tone without dominating the token budget. These are illustrative
 * outputs — the model adapts them to the HR prompt, it does not copy them.
 */
const FEW_SHOT_EXAMPLES = `
EXAMPLE 1
HR prompt: "computer vision intern for the healthcare AI team, deep learning, 6 month internship, on-site Bangalore"
JSON:
{
  "title": "Computer Vision Intern (Deep Learning)",
  "summary": "Train and deploy deep-learning models on real clinical datasets alongside our Healthcare AI team.",
  "team": "Healthcare AI",
  "location": "Bangalore",
  "workMode": "on_site",
  "jobType": "internship",
  "experience": "student_0_1",
  "jobFamily": "Software, AI & Computational Engineering",
  "subFamily": "Machine Learning & Embedded Intelligence Engineering",
  "about": "ARTPARK builds AI and robotics that reach real people across India. On the Healthcare AI team you'll work on computer-vision models that run on genuine clinical data, guided by researchers who ship to the field.",
  "doing": [
    "Train and evaluate deep-learning models on annotated clinical image datasets",
    "Turn research prototypes into deployable, tested inference code",
    "Profile and optimise models for on-device and edge deployment",
    "Collaborate with clinicians and engineers to frame the problem correctly"
  ],
  "looking": [
    "Working knowledge of deep learning and computer vision",
    "Strong Python; comfort with PyTorch or TensorFlow",
    "Currently pursuing or recently completed a degree in CS, EE, or a related field"
  ],
  "nice": ["Exposure to medical imaging", "Experience deploying models to edge hardware"],
  "requiredSkills": ["Deep Learning", "Computer Vision", "Python", "Model Training", "Model Deployment"],
  "niceToHaveSkills": ["PyTorch", "Medical Imaging"],
  "suggestedSalaryBand": { "min": 6, "max": 9 }
}

EXAMPLE 2
HR prompt: "senior robotics engineer, autonomous ground robots, 5-9 years, hybrid Bangalore"
JSON:
{
  "title": "Senior Robotics Engineer",
  "summary": "Lead the autonomy stack for our next generation of field robots.",
  "team": "Advanced Robotics",
  "location": "Bangalore",
  "workMode": "hybrid",
  "jobType": "full_time",
  "experience": "5_9",
  "jobFamily": "Systems, Hardware & Advanced Engineering",
  "subFamily": "Robotics Engineering",
  "about": "ARTPARK's robotics group builds machines that work in the messy real world — farms, roads, warehouses across India. You'll own the autonomy stack end to end, from perception to control, on robots that ship.",
  "doing": [
    "Design and build the navigation, SLAM, and control stack for autonomous ground robots",
    "Take algorithms from simulation to reliable operation on real hardware",
    "Run and analyse field trials, and close the loop on failures",
    "Mentor junior engineers and set the technical direction for the autonomy team",
    "Partner with hardware and product teams to hit deployment targets"
  ],
  "looking": [
    "5+ years building robotics or autonomy systems that ran on real hardware",
    "Strong C++ and ROS2; solid grasp of SLAM, motion planning, or control",
    "A track record of shipping, not just prototyping"
  ],
  "nice": ["Experience with sensor fusion", "Field-robotics or AMR deployment experience"],
  "requiredSkills": ["C++", "ROS2", "SLAM", "Motion Planning", "Control Systems"],
  "niceToHaveSkills": ["Sensor Fusion", "Field Robotics"],
  "suggestedSalaryBand": { "min": 24, "max": 38 }
}
`.trim();

/** The system prompt — the fixed structure, tone, and hard rules. */
export function jdSystemPrompt(): string {
  return [
    'You are a senior technical recruiter at ARTPARK, an Indian deep-tech research park at IISc',
    'Bangalore working on robotics, AI, healthcare technology, and aerospace. You write job',
    "descriptions in ARTPARK's voice: concise, concrete, and mission-driven — never corporate filler.",
    '',
    'Given a short hiring prompt, produce ONE complete job description as a STRICT JSON object with',
    'EXACTLY these keys (no prose, no markdown fences):',
    '{',
    '  "title": string,                 // a real role title',
    '  "summary": string,               // ONE line, what the role is about',
    '  "team": string,                  // the team/group, e.g. "Healthcare AI", "Advanced Robotics"',
    '  "location": string,              // usually "Bangalore"',
    '  "workMode": one of WORK_MODES,',
    '  "jobType": one of JOB_TYPES,',
    '  "experience": one of EXPERIENCE_BANDS,',
    '  "jobFamily": one of the ALLOWED JOB FAMILIES below (exact string),',
    '  "subFamily": one of the ALLOWED SUB-FAMILIES for that family (exact string),',
    '  "about": string,                 // 2-3 sentences on the team + mission, Indian deep-tech context',
    '  "doing": string[],               // 4-6 short, action-led "what you\'ll do" bullets',
    '  "looking": string[],             // 3-5 "what we\'re looking for" bullets',
    '  "nice": string[],                // 0-4 nice-to-have bullets',
    '  "requiredSkills": string[],      // 4-8 short canonical skill names',
    '  "niceToHaveSkills": string[],    // 0-6 short canonical skill names',
    '  "suggestedSalaryBand": { "min": number, "max": number }  // LPA (INR lakhs/annum), a SUGGESTION only',
    '}',
    '',
    'HARD RULES:',
    '- jobFamily MUST be copied verbatim from the ALLOWED JOB FAMILIES list.',
    '- subFamily MUST be copied verbatim from the sub-families listed under the chosen family.',
    '- Do NOT invent a family/sub-family or pick a close-sounding one. If unsure, still pick the best',
    '  match from the allowed lists — never output a value outside them.',
    '- Bullets are short (one line each), start with a verb, and are specific to the role.',
    '- "doing" has 4 to 6 items. Keep the whole thing tight.',
    '- suggestedSalaryBand is a rough market suggestion in LPA; ARTPARK finance sets the real number.',
    '- Output ONLY the JSON object.',
  ].join('\n');
}

/** The allowed-taxonomy block, injected so the model picks from the exact set. */
export function taxonomyBlock(
  familiesWithSubs: { family: string; subs: readonly string[] }[],
): string {
  const lines = familiesWithSubs.map((f) => `- ${f.family}\n    subs: ${f.subs.join(' | ')}`);
  return ['ALLOWED JOB FAMILIES (and their sub-families):', ...lines].join('\n');
}

/** The user prompt: the enum values, the few-shot examples, and the HR hiring prompt. */
export function jdUserPrompt(
  hrPrompt: string,
  taxonomy: string,
  opts?: { retryReason?: string },
): string {
  return [
    `WORK_MODES: ${WORK_MODES.join(' | ')}`,
    `JOB_TYPES: ${JOB_TYPES.join(' | ')}`,
    `EXPERIENCE_BANDS: ${EXPERIENCE_BANDS.join(' | ')}`,
    '',
    taxonomy,
    '',
    FEW_SHOT_EXAMPLES,
    '',
    opts?.retryReason
      ? `IMPORTANT: your previous answer was rejected because ${opts.retryReason}. Choose jobFamily and subFamily ONLY from the allowed lists above, copied verbatim.`
      : '',
    `HR prompt: "${hrPrompt}"`,
    'Return the JSON now.',
  ]
    .filter((l) => l !== '')
    .join('\n');
}
