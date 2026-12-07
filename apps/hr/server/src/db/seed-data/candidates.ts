/**
 * The 12 v8 candidates, ported from the v8 hiring file (`const CANDIDATES` lines 404–537) merged
 * with their expectations/culture markers (`CANDIDATE_EXTRA` lines 662–675). Kept as a faithful
 * transcript using v8 display labels (workModes 'On-site', notice '60 days', experience 'PhD + 1
 * year'); the seed converts these to contract code values via `mappers.ts` and assembles the
 * canonical CandidateProfile JSON. jobFamilies/subFamilies are already frozen taxonomy strings.
 *
 * The 4 deliberate FIT-edge candidates (exploring status, non-Bangalore, salary exactly +15%/+30%
 * over band, unknown CTC) live in `edge-candidates.ts` so the ported set stays pure v8.
 */
import type { JobFamily, SubFamily } from '@artpark/shared-types';

export interface V8Candidate {
  id: string;
  name: string;
  initials: string;
  tagline: string;
  location: string; // v8 label ('Bangalore', 'Mumbai (open to Bangalore)')
  notice: string; // v8 label ('Immediate', '60 days')
  experience: string; // v8 label ('4 years', 'PhD + 1 year')
  jobFamilies: JobFamily[];
  subFamilies: SubFamily[];
  workModes: string[]; // v8 labels
  tracks: string[]; // already codes ('artpark' | 'startup')
  education: string;
  current: string;
  skills: string[];
  status: string; // v8 candidate.status ('active' | 'open')
  lookingFor: string;
  proud: string;
  // from CANDIDATE_EXTRA:
  expectedCtc: number;
  currentCtc: number;
  cultureTags: string[];
  cultureFit: number;
  resumeSummary: string;
}

export const V8_CANDIDATES: readonly V8Candidate[] = [
  {
    id: 'c01',
    name: 'Priya Sharma',
    initials: 'PS',
    tagline: 'Robotics engineer who likes shipping hardware',
    location: 'Bangalore',
    notice: '60 days',
    experience: '4 years',
    jobFamilies: [
      'Systems, Hardware & Advanced Engineering',
      'Software, AI & Computational Engineering',
    ],
    subFamilies: ['Robotics Engineering', 'Embedded Software Engineering'],
    workModes: ['Hybrid', 'On-site'],
    tracks: ['startup', 'artpark'],
    education: 'BTech CS, IIT Bombay',
    current: 'ML Engineer at Stealth Robotics Co.',
    skills: ['ROS2', 'C++', 'Python', 'SLAM', 'Embedded Linux'],
    status: 'active',
    lookingFor: 'Looking for early-stage robotics work with field deployment.',
    proud:
      'Built and deployed a perception stack for a warehouse AMR fleet at my last company — shipped to 4 sites, ran for 18 months without intervention.',
    expectedCtc: 30,
    currentCtc: 22,
    cultureTags: ['mission-driven', 'ships-hardware', 'field-deploys'],
    cultureFit: 88,
    resumeSummary:
      'BTech CS IIT Bombay (2020). 4 years at Stealth Robotics — owned the perception stack for AMR fleet, shipped to 4 warehouses. ROS2/Nav2 + C++ + sensor fusion. Published 1 paper at ICRA. References from her current CTO available.',
  },
  {
    id: 'c02',
    name: 'Arjun Iyer',
    initials: 'AI',
    tagline: 'PhD in computer vision, looking to move to industry',
    location: 'Bangalore',
    notice: 'Immediate',
    experience: 'PhD + 1 year',
    jobFamilies: [
      'Software, AI & Computational Engineering',
      'Applied Research & Scientific Development',
    ],
    subFamilies: [
      'Machine Learning & Embedded Intelligence Engineering',
      'Research & Program Management',
    ],
    workModes: ['On-site', 'Hybrid'],
    tracks: ['artpark', 'startup'],
    education: 'PhD Computer Vision, IISc Bangalore',
    current: 'Postdoc Researcher, IISc',
    skills: ['PyTorch', 'Computer Vision', 'Medical Imaging', 'DICOM', 'Self-supervised learning'],
    status: 'active',
    lookingFor: 'Industry research roles where I can publish but also see things deploy.',
    proud:
      'First-author paper at MICCAI 2025 on self-supervised pretraining for chest X-ray models — replicated to 3 Indian hospital cohorts.',
    expectedCtc: 22,
    currentCtc: 18,
    cultureTags: ['research-rigorous', 'mission-driven', 'publishes'],
    cultureFit: 95,
    resumeSummary:
      'PhD Computer Vision IISc (2024). 1 year postdoc continuing the same group. 5 first-author papers including MICCAI 2025 best-paper finalist. Comfortable with PyTorch + DICOM + self-supervised pre-training. Already collaborates informally with the ARTPARK Healthcare AI team.',
  },
  {
    id: 'c03',
    name: 'Neha Reddy',
    initials: 'NR',
    tagline: 'Founding engineer at a stealth Y Combinator startup',
    location: 'Bangalore',
    notice: '90 days',
    experience: '6 years',
    jobFamilies: [
      'Software, AI & Computational Engineering',
      'Executive Leadership, Strategy & Venture Creation',
    ],
    subFamilies: [
      'Software Engineering',
      'Generative AI Engineering',
      'Venture Operations Management',
    ],
    workModes: ['Hybrid', 'Remote (India)'],
    tracks: ['startup'],
    education: 'BTech CS, IIT Madras',
    current: 'Founding Engineer, Stealth (YC W24)',
    skills: ['Python', 'Go', 'LLMs', 'RAG', 'Distributed Systems', 'AWS'],
    status: 'open',
    lookingFor: 'Co-founder or founding team role on something hardware-adjacent.',
    proud:
      'Built the entire backend + ML infra of our YC startup as the second engineer. From 0 to 50k DAU in 8 months.',
    expectedCtc: 60,
    currentCtc: 48,
    cultureTags: ['hungry', 'startup-pace', 'founder-mindset'],
    cultureFit: 72,
    resumeSummary:
      'BTech CS IIT Madras (2018). 6 years engineering — Razorpay backend then founding engineer at a YC W24 stealth startup. Built the entire ML infra of the YC startup from 0 to 50k DAU. Strong systems + LLM operationalisation chops.',
  },
  {
    id: 'c04',
    name: 'Rohan Banerjee',
    initials: 'RB',
    tagline: 'Embedded systems engineer, drone hardware specialist',
    location: 'Bangalore',
    notice: '30 days',
    experience: '5 years',
    jobFamilies: ['Systems, Hardware & Advanced Engineering'],
    subFamilies: ['Electronics Design & Engineering', 'Flight Testing & UAV Operations'],
    workModes: ['On-site'],
    tracks: ['startup', 'artpark'],
    education: 'MTech Aerospace, IIT Kanpur',
    current: 'Senior Hardware Engineer, Asteria Aerospace',
    skills: ['STM32', 'RTOS', 'PCB Design', 'Drone autopilots', 'PX4'],
    status: 'active',
    lookingFor: 'Drone or robotics hardware role with real field deployment.',
    proud:
      'Led the firmware redesign for a logistics drone — extended flight time by 22% and reduced field failures by 60%.',
    expectedCtc: 28,
    currentCtc: 21,
    cultureTags: ['ships-hardware', 'field-deploys', 'operational-excellence'],
    cultureFit: 82,
    resumeSummary:
      'MTech Aerospace IIT Kanpur (2019). 5 years at Asteria Aerospace — Senior Hardware Engineer for logistics drones. Led firmware redesign that improved flight time 22%. Strong embedded + PX4 + RTOS background.',
  },
  {
    id: 'c05',
    name: 'Ananya Krishnan',
    initials: 'AK',
    tagline: 'Product designer for B2B and internal tools',
    location: 'Bangalore',
    notice: '60 days',
    experience: '4 years',
    jobFamilies: ['Design, Human Factors & User Experience'],
    subFamilies: ['Product & Visual Design'],
    workModes: ['Hybrid', 'Remote (India)'],
    tracks: ['artpark', 'startup'],
    education: 'B.Des, NID Ahmedabad',
    current: 'Senior Product Designer, Razorpay',
    skills: ['Figma', 'Design systems', 'B2B UX', 'Prototyping', 'User research'],
    status: 'open',
    lookingFor: 'Design lead role at a deep-tech startup or research org.',
    proud:
      "Rebuilt the entire design system for Razorpay's merchant dashboard — used by 50+ engineers across 4 product teams.",
    expectedCtc: 28,
    currentCtc: 22,
    cultureTags: ['mission-driven', 'craft-obsessed', 'systems-thinking'],
    cultureFit: 78,
    resumeSummary:
      'B.Des NID Ahmedabad (2020). 4 years at Razorpay — Senior Product Designer, rebuilt their merchant dashboard design system used by 50+ engineers. Strong B2B + internal tools background. Looking for design-lead role at a deep-tech org.',
  },
  {
    id: 'c06',
    name: 'Karthik Subramanian',
    initials: 'KS',
    tagline: 'Programme manager, ex-McKinsey, deep-tech focus',
    location: 'Bangalore',
    notice: '90 days',
    experience: '8 years',
    jobFamilies: ['Program, Portfolio & R&D Operations', 'People, Finance & Innovation Enablement'],
    subFamilies: ['Innovation Program Management', 'Venture Creation & Innovation Leadership'],
    workModes: ['Hybrid'],
    tracks: ['artpark'],
    education: 'MBA, IIM Ahmedabad',
    current: 'Engagement Manager, McKinsey & Co.',
    skills: ['Programme management', 'Stakeholder management', 'Deep tech', 'Government'],
    status: 'active',
    lookingFor: 'Move into deep-tech research org or innovation foundation.',
    proud:
      'Led a 2-year programme for an Indian government think-tank on AI policy — output adopted into MeitY guidelines.',
    expectedCtc: 48,
    currentCtc: 42,
    cultureTags: ['mission-driven', 'consulting-rigour', 'stakeholder-management'],
    cultureFit: 80,
    resumeSummary:
      'MBA IIM Ahmedabad. 8 years at McKinsey — currently Engagement Manager. Led 2-year MeitY-funded AI policy programme. Looking to move from consulting to deep-tech operating role.',
  },
  {
    id: 'c07',
    name: 'Meera Nair',
    initials: 'MN',
    tagline: 'Full-stack engineer, ex-Swiggy, building toward founder',
    location: 'Bangalore',
    notice: '30 days',
    experience: '5 years',
    jobFamilies: ['Software, AI & Computational Engineering'],
    subFamilies: ['Software Engineering'],
    workModes: ['Hybrid', 'Remote (India)'],
    tracks: ['startup', 'artpark'],
    education: 'BTech CS, BITS Pilani',
    current: 'Staff Engineer, Swiggy',
    skills: ['React', 'Node.js', 'TypeScript', 'PostgreSQL', 'AWS'],
    status: 'open',
    lookingFor: 'Founding engineer role at a serious deep-tech startup.',
    proud: "Built Swiggy's real-time order tracking system that handles 8M+ orders a day.",
    expectedCtc: 36,
    currentCtc: 30,
    cultureTags: ['hungry', 'startup-pace', 'craft-obsessed'],
    cultureFit: 84,
    resumeSummary:
      'BTech CS BITS Pilani (2019). 5 years at Swiggy — Staff Engineer, built the real-time order tracking that handles 8M+ orders/day. Looking for founding-engineer role at a deep-tech startup.',
  },
  {
    id: 'c08',
    name: 'Aditya Verma',
    initials: 'AV',
    tagline: 'Chartered Accountant, ex-Big4, social-sector finance',
    location: 'Bangalore',
    notice: '60 days',
    experience: '6 years',
    jobFamilies: ['People, Finance & Innovation Enablement'],
    subFamilies: ['Financial Accounting, Taxation, & Compliance'],
    workModes: ['On-site', 'Hybrid'],
    tracks: ['artpark'],
    education: 'CA, ICAI; B.Com Hons, DU',
    current: 'Senior Manager, EY',
    skills: ['Financial controls', 'GST', 'Statutory compliance', 'Non-profit accounting', 'Audit'],
    status: 'active',
    lookingFor: 'Move to a non-profit / research foundation finance role.',
    proud: "Led the audit + restructuring of an INR 200cr non-profit's books over 18 months.",
    expectedCtc: 22,
    currentCtc: 19,
    cultureTags: ['mission-driven', 'operational-excellence', 'non-profit-experience'],
    cultureFit: 92,
    resumeSummary:
      "CA (ICAI). 6 years at EY — Senior Manager. Specifically led restructure of a INR 200cr non-profit's books over 18 months. Strong on compliance + non-profit GST nuance.",
  },
  {
    id: 'c09',
    name: 'Sneha Pillai',
    initials: 'SP',
    tagline: 'Investment analyst, deep-tech VC background',
    location: 'Bangalore',
    notice: '60 days',
    experience: '3 years',
    jobFamilies: [
      'People, Finance & Innovation Enablement',
      'Executive Leadership, Strategy & Venture Creation',
    ],
    subFamilies: ['Venture Creation & Innovation Leadership', 'Venture Operations Management'],
    workModes: ['On-site', 'Hybrid'],
    tracks: ['artpark', 'startup'],
    education: 'BTech EE, IIT Delhi + MBA, ISB',
    current: 'Senior Associate, Pi Ventures',
    skills: ['Investment analysis', 'Deep tech', 'Diligence', 'Founder evaluation'],
    status: 'active',
    lookingFor: 'Investment / portfolio role at a deep-tech foundation or fund.',
    proud: 'Sourced and led DD on 4 portfolio companies at Pi — 2 are now Series A.',
    expectedCtc: 20,
    currentCtc: 17,
    cultureTags: ['mission-driven', 'analytical', 'deep-tech-fluent'],
    cultureFit: 86,
    resumeSummary:
      'BTech EE IIT Delhi + MBA ISB. 3 years at Pi Ventures — Senior Associate, sourced 4 portfolio cos, 2 are now Series A. Wants to move from analyst seat to operating side.',
  },
  {
    id: 'c10',
    name: 'Vikram Gupta',
    initials: 'VG',
    tagline: 'NLP / Gen AI engineer, Indic languages focus',
    location: 'Bangalore',
    notice: 'Immediate',
    experience: '4 years',
    jobFamilies: ['Software, AI & Computational Engineering'],
    subFamilies: [
      'Generative AI Engineering',
      'Machine Learning & Embedded Intelligence Engineering',
    ],
    workModes: ['Hybrid', 'Remote (India)'],
    tracks: ['artpark', 'startup'],
    education: 'MS NLP, CMU',
    current: 'AI Engineer, Krutrim',
    skills: ['LLMs', 'PyTorch', 'Indic NLP', 'Transformers', 'Fine-tuning'],
    status: 'active',
    lookingFor: 'Frontier work on Indic language models or applied research.',
    proud:
      'Co-led a 12B-param Indic LLM fine-tune at Krutrim — open-sourced, 4k+ HuggingFace downloads.',
    expectedCtc: 32,
    currentCtc: 26,
    cultureTags: ['research-rigorous', 'mission-driven', 'open-source'],
    cultureFit: 88,
    resumeSummary:
      'MS NLP CMU. 4 years AI engineering — currently at Krutrim. Co-led a 12B-param Indic LLM fine-tune, open-sourced, 4k+ HuggingFace downloads. Strong applied + frontier mindset.',
  },
  {
    id: 'c11',
    name: 'Tanvi Joshi',
    initials: 'TJ',
    tagline: 'Robotics PhD, manipulation specialist',
    location: 'Mumbai (open to Bangalore)',
    notice: '60 days',
    experience: 'PhD + 2 years',
    jobFamilies: [
      'Systems, Hardware & Advanced Engineering',
      'Applied Research & Scientific Development',
    ],
    subFamilies: ['Robotics Engineering', 'Research & Program Management'],
    workModes: ['On-site'],
    tracks: ['artpark'],
    education: 'PhD Robotics, IIT Bombay',
    current: 'Postdoc, IIT Bombay',
    skills: ['Manipulation', 'RL', 'Sim2Real', 'PyTorch', 'ROS'],
    status: 'open',
    lookingFor: 'Industry research role on dexterous manipulation.',
    proud:
      'PhD thesis on sim-to-real transfer for dexterous in-hand manipulation — 3 first-author papers at ICRA/RSS.',
    expectedCtc: 26,
    currentCtc: 18,
    cultureTags: ['research-rigorous', 'publishes', 'mission-driven'],
    cultureFit: 90,
    resumeSummary:
      'PhD Robotics IIT Bombay (2023). 2 years postdoc continuing. 3 first-author ICRA/RSS papers on sim-to-real for in-hand manipulation. Wants industry research role.',
  },
  {
    id: 'c12',
    name: 'Harini Murali',
    initials: 'HM',
    tagline: 'Developer relations + technical writing',
    location: 'Bangalore',
    notice: '30 days',
    experience: '4 years',
    jobFamilies: ['Customer Discovery, Partnerships & Technical Advisory'],
    subFamilies: [
      'Technical Operations & Strategy Management',
      'Marketing & Communications Management',
    ],
    workModes: ['Hybrid', 'Remote (India)'],
    tracks: ['artpark', 'startup'],
    education: 'BTech IT, VIT',
    current: 'DevRel Lead, Postman',
    skills: ['Technical writing', 'Developer marketing', 'Open source', 'Community building'],
    status: 'active',
    lookingFor: 'DevRel lead role at a deep-tech org with open-source DNA.',
    proud:
      "Grew Postman's developer community in India from 8k to 80k via talks, workshops, and content.",
    expectedCtc: 30,
    currentCtc: 24,
    cultureTags: ['craft-obsessed', 'community-builder', 'open-source'],
    cultureFit: 85,
    resumeSummary:
      'BTech IT VIT. 4 years at Postman — DevRel Lead, grew Indian community from 8k to 80k. Strong technical writing + open-source community DNA.',
  },
];
