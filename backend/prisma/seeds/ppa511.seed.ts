import 'dotenv/config';
import { createHash } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import {
  AcademicContentStatus,
  CourseDifficulty,
  CourseStatus,
  MaterialType,
  QuestionCategory,
  QuestionDifficulty,
  QuestionType,
  Prisma,
} from '@prisma/client';
import {
  DeleteObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createSeedPrisma } from './seed-db';
import { ensureQuestionVersionId } from './question-version.seed';

const COURSE_ID = '897cb9f8-b928-446c-8f2c-4356890ea6a5';
const COURSE_CODE = 'PPA-511';
const UNIT_SLUG = 'ppa-511';
const INSTRUCTOR_EMAIL = 'aaronrono427@gmail.com';

const driveViewerUrl = (fileId: string): string =>
  `https://drive.google.com/file/d/${fileId}/view?usp=drive_link`;

const LEARNING_OUTCOMES = [
  'Describe the design and operation of clean rooms.',
  'Discuss sterile preparations manufactured in clean rooms, including injections, ophthalmic preparations, ointments, and implants.',
  'Explain how formulation properties influence the choice of sterilization method.',
  'Discuss preservation of multidose preparations, product stability, sterilization methods, sterility tests, and pyrogen tests.',
  'Describe the importance of sterile-product container design and isotonicity adjustment.',
];

const WEEKLY_SCHEDULE = [
  'Week 1: Design and operation of cleanrooms; lecture and class discussion; outcome 1; Hugo and Russell, chapter 23.',
  'Week 2: Injections, eye drops, and lotions; lecture and class discussion; outcome 2; Hugo and Russell, chapter 22.',
  'Week 3: Ophthalmic ointments and implants; lecture and class discussion; outcome 2; Hugo and Russell, chapter 22.',
  'Week 4: CAT I.',
  'Week 5: Formulation and choice of sterilization methods; lecture and class discussion; outcome 3; Hugo and Russell, chapter 21.',
  'Week 6: Preservation of multidose preparations; preservation practical; outcome 4; Hugo and Russell, chapter 17.',
  'Week 7: Continued preservation of multidose preparations; lecture and class discussion; outcome 4; Hugo and Russell, chapter 17.',
  'Week 8: Product stability and sterilization methods; lecture and class discussion; outcome 4; Hugo and Russell, chapter 17.',
  'Week 9: CAT II.',
  'Week 10: Sterile-product container design; lecture and class discussion; outcome 5; Hugo and Russell, chapter 17.',
  'Week 11: Isotonicity adjustments; practical; outcome 5; Hugo and Russell, chapter 22.',
  'Week 12: Isotonicity adjustments and sodium chloride equivalents; lecture and class discussion; outcome 5; Hugo and Russell, chapter 22.',
  'Week 13: Written examinations.',
  'Week 14: Oral examinations.',
];

const TOPICS = [
  {
    order: 1,
    slug: 'cleanroom-design-and-operation',
    name: 'Cleanroom Design and Operation',
    description:
      'Cleanroom layout, air handling, environmental control, and operational principles.',
    outcomes: [1],
  },
  {
    order: 2,
    slug: 'cleanroom-personnel-and-contamination-control',
    name: 'Cleanroom Personnel and Contamination Control',
    description:
      'Personnel practices, gowning, movement, and contamination-control behaviours.',
    outcomes: [1],
  },
  {
    order: 3,
    slug: 'parenteral-preparations-and-pharmaceutical-water',
    name: 'Parenteral Preparations and Pharmaceutical Water',
    description:
      'Injection products, pharmaceutical water grades, and aseptic preparation considerations.',
    outcomes: [2],
  },
  {
    order: 4,
    slug: 'ophthalmic-preparations',
    name: 'Ophthalmic Preparations',
    description:
      'Sterile eye drops and ophthalmic lotions, including formulation and use considerations.',
    outcomes: [2, 5],
  },
  {
    order: 5,
    slug: 'ophthalmic-ointments-and-implants',
    name: 'Ophthalmic Ointments and Implants',
    description: 'Sterile ophthalmic ointments and implantable dosage forms.',
    outcomes: [2],
  },
  {
    order: 6,
    slug: 'sterilization-method-selection',
    name: 'Formulation and Sterilization Method Selection',
    description:
      'Selection of terminal or aseptic processing approaches in relation to product and packaging stability.',
    outcomes: [3, 4],
  },
  {
    order: 7,
    slug: 'multidose-preservation',
    name: 'Preservation of Multidose Preparations',
    description:
      'Preservative selection, compatibility, and protection against contamination during repeated use.',
    outcomes: [4],
  },
  {
    order: 8,
    slug: 'sterility-testing',
    name: 'Sterility Testing',
    description:
      'Principles and limits of direct inoculation and membrane-filtration sterility tests.',
    outcomes: [4],
  },
  {
    order: 9,
    slug: 'pyrogen-and-endotoxin-testing',
    name: 'Pyrogen and Endotoxin Testing',
    description:
      'Pyrogen risk and the scope of bacterial endotoxin testing methods.',
    outcomes: [4],
  },
  {
    order: 10,
    slug: 'product-stability-and-container-design',
    name: 'Product Stability and Sterile Container Design',
    description:
      'Product-container compatibility, closure integrity, and effects of sterilization on stability.',
    outcomes: [4, 5],
  },
  {
    order: 11,
    slug: 'isotonicity-adjustment',
    name: 'Isotonicity Adjustment',
    description:
      'Tonicity principles and sodium-chloride-equivalent calculations for suitable preparations.',
    outcomes: [5],
  },
] as const;

const MATERIALS = [
  {
    id: 'ppa511-material-cleanroom-design',
    legacyFileId: 'ppa511-file-cleanroom-design',
    driveFileId: '1t115ytna79KUYlS88YuX45JZYNFL0QpX',
    filename: '1. KU lec 1 CLEANROOMS - DESIGN AND USE DESIGN FEATURES (1).pdf',
    title: 'Lecture 1 - Cleanroom Design and Use',
    description:
      'Course lecture material on cleanroom design, use, and design features.',
    topicOrder: 1,
    sourceCitation:
      'PPA 511 lecture material, provided in the course materials folder.',
  },
  {
    id: 'ppa511-material-cleanroom-personnel',
    legacyFileId: 'ppa511-file-cleanroom-personnel',
    driveFileId: '1392WrCOMqfxuVoJUaIFESGMEGBLv1tEk',
    filename: '2. KU Lec 2 Introduction to Cleanrooms ( People Aspect) (1).pdf',
    title: 'Lecture 2 - Cleanroom People Aspect',
    description:
      'Course lecture material on personnel practices in cleanrooms.',
    topicOrder: 2,
    sourceCitation:
      'PPA 511 lecture material, provided in the course materials folder.',
  },
  {
    id: 'ppa511-material-preservation',
    legacyFileId: 'ppa511-file-preservation',
    driveFileId: '1r5J78dwAFaIs9nrReaw4GLbESAWQkp_a',
    filename: '3. KU LEC PRESERVATION-OF-PHARMACEUTICAL-PRODUCTS-.pdf',
    title: 'Lecture 3 - Preservation of Pharmaceutical Products',
    description:
      'Course lecture material on preservation and product stability.',
    topicOrder: 7,
    sourceCitation:
      'PPA 511 lecture material, provided in the course materials folder.',
  },
  {
    id: 'ppa511-material-sterile-products',
    legacyFileId: 'ppa511-file-sterile-products',
    driveFileId: '1pcsZaq_9-1Xawm92D-0PxTtt0EwjfDo2',
    filename: '4. ASTERILE PRODUCTS  SD aa1.pdf',
    title: 'Lecture 4 - Aseptic Products',
    description: 'Course lecture material on aseptic and sterile products.',
    topicOrder: 3,
    sourceCitation:
      'PPA 511 lecture material, provided in the course materials folder.',
  },
  {
    id: 'ppa511-material-implants',
    legacyFileId: 'ppa511-file-implants',
    driveFileId: '14oArxQQcQ9f2tdxSnkKFs443Wyvc4pgo',
    filename: '5. IMPLANTS.pdf',
    title: 'Lecture 5 - Implants',
    description: 'Course lecture material on pharmaceutical implants.',
    topicOrder: 5,
    sourceCitation:
      'PPA 511 lecture material, provided in the course materials folder.',
  },
  {
    id: 'ppa511-material-ophthalmic',
    legacyFileId: 'ppa511-file-ophthalmic',
    driveFileId: '1vku8jBSxENfeOJcMHOaWj__JT4DfHex_',
    filename: '6. OPTHALMIC PRODUCTS.pdf',
    title: 'Lecture 6 - Ophthalmic Products',
    description: 'Course lecture material on ophthalmic preparations.',
    topicOrder: 4,
    sourceCitation:
      'PPA 511 lecture material, provided in the course materials folder.',
  },
  {
    id: 'ppa511-material-outline',
    legacyFileId: 'ppa511-file-outline',
    driveFileId: '1lSyKD9_s-6vDgBAf7jnjuG998IIDozre',
    filename: 'Course Outline PPA 511 FORMULATION OF STERILE PREPARATIONS.pdf',
    title: 'PPA 511 Course Outline',
    description:
      'Official unit outline, learning outcomes, weekly schedule, assessment scheme, and recommended references.',
    sourceCitation:
      'Kenyatta University, PPA 511 course outline, reference KU/ACAD/PPCP/8.5-3/01, issue 1.0/2018.',
  },
  {
    id: 'ppa511-material-assignment',
    legacyFileId: 'ppa511-file-assignment',
    driveFileId: '1lQKqhuNn5G-N7XDigZQWjIzLFQeeE9PL',
    filename: 'PPA 511  ASSIGNMENT   JUNE 2024.pdf',
    title: 'PPA 511 Assignment - June 2024',
    description:
      'Assignment brief covering pharmaceutical water, sterility and pyrogen testing, and effects of sterilization on dosage forms.',
    sourceCitation: 'PPA 511 assignment brief, June 2024.',
  },
] as const;

type QuestionSpec = {
  prompt: string;
  answer: string;
  distractors: [string, string, string];
  explanation: string;
  sourceTag: string;
  difficulty: QuestionDifficulty;
};

const question = (
  prompt: string,
  answer: string,
  distractors: [string, string, string],
  explanation: string,
  sourceTag: string,
  difficulty = QuestionDifficulty.medium,
): QuestionSpec => ({
  prompt,
  answer,
  distractors,
  explanation,
  sourceTag,
  difficulty,
});

const TOPIC_QUIZZES: Record<string, QuestionSpec[]> = {
  'cleanroom-design-and-operation': [
    question(
      'Which design feature most directly reduces the entry of airborne particles into a critical cleanroom?',
      'Filtered air supply maintained with a validated pressure cascade',
      [
        'Open doors between classified areas',
        'Unfiltered recirculated air',
        'A shared return-air path from uncontrolled rooms',
      ],
      'Appropriately filtered air and controlled pressure differentials help limit ingress of contamination. The design must be validated for its intended classification and process.',
      'reference-hugo-russell-ch23',
    ),
    question(
      'Why are cleanroom environmental conditions monitored during sterile-product operations?',
      'To provide evidence that the controlled environment remains within defined limits',
      [
        'To prove that every finished unit is sterile',
        'To replace aseptic technique training',
        'To determine the active ingredient concentration',
      ],
      'Environmental monitoring supports process control and investigation; it does not by itself prove the sterility of every finished unit.',
      'reference-hugo-russell-ch23',
    ),
    question(
      'What does a cleanroom particle classification specify?',
      'Maximum permitted airborne-particle concentrations for specified particle sizes per cubic metre',
      [
        'The number of staff permitted to work during a shift',
        'The sterility of every finished product unit',
        'The temperature range of the storage warehouse',
      ],
      'The cleanroom lecture defines classification by maximum allowable concentrations of specified airborne particle sizes.',
      'lecture-cleanroom-design',
    ),
    question(
      'In cleanroom occupancy terminology, what does the at-rest state mean?',
      'No personnel are present in the cleanroom',
      [
        'The room is under construction and services are incomplete',
        'The room is operating with the specified number of staff working',
        'The room has no environmental controls in operation',
      ],
      'The lecture distinguishes at-rest, with no personnel present, from operational conditions with staff working.',
      'lecture-cleanroom-design',
    ),
    question(
      'Which conditions, in addition to airborne particles, are controlled in a cleanroom?',
      'Temperature, humidity, and pressure',
      [
        'Product price, batch size, and expiry date',
        'Staff seniority, shift length, and workload',
        'Lighting colour, wall decoration, and room occupancy alone',
      ],
      'The cleanroom definition identifies temperature, humidity, and pressure as controlled environmental parameters.',
      'lecture-cleanroom-design',
    ),
  ],
  'cleanroom-personnel-and-contamination-control': [
    question(
      'Which operator behaviour best supports contamination control in a cleanroom?',
      'Minimizing unnecessary movement and avoiding disruption of first air over exposed product',
      [
        'Reaching across exposed product to save time',
        'Entering and exiting frequently without following gowning procedures',
        'Speaking directly over open sterile components',
      ],
      'Movement, airflow disruption, and poor aseptic behaviour can increase contamination risk around exposed sterile product.',
      'lecture-cleanroom-people-aspect',
    ),
    question(
      'What is the primary purpose of cleanroom gowning?',
      'To reduce particles and microorganisms shed by personnel into the controlled area',
      [
        'To sterilize the room after each operator enters',
        'To make environmental monitoring unnecessary',
        'To prevent all contamination under any circumstances',
      ],
      'Personnel are a significant potential source of particles and microorganisms. Gowning reduces, but does not eliminate, that contribution.',
      'lecture-cleanroom-people-aspect',
    ),
    question(
      'Which source is identified as the largest contributor to cleanroom contamination in the introductory lecture?',
      'People',
      ['Room structure', 'Ventilation', 'Equipment'],
      'The lecture identifies people as the largest listed source, emphasizing the importance of personnel controls.',
      'lecture-cleanroom-people-aspect',
    ),
    question(
      'What should an operator do if a cleanroom garment is soiled or visibly worn?',
      'Change it before continuing work in the cleanroom',
      [
        'Cover the affected area with ordinary adhesive tape',
        'Continue working if the garment still feels comfortable',
        'Remove it and place it in an unapproved storage area',
      ],
      'The cleanroom protocol says garments should be changed when soiled or showing visible signs of wear.',
      'lecture-cleanroom-people-aspect',
    ),
    question(
      'How should personnel move from the gowning area into the clean area through an airlock?',
      'One person at a time, moving slowly',
      [
        'As a group, moving quickly to reduce time in the airlock',
        'With the door held open to improve ventilation',
        'Without using their individual access controls',
      ],
      'The lecture calls for one person at a time and slow movement to reduce particle migration between areas.',
      'lecture-cleanroom-people-aspect',
    ),
  ],
  'parenteral-preparations-and-pharmaceutical-water': [
    question(
      'Which statement best describes the role of Water for Injection in parenteral manufacture?',
      'It is a controlled pharmaceutical water grade used where the applicable process or formulation requires it',
      [
        'It is interchangeable with any drinking water after boiling',
        'It guarantees that the finished product is pyrogen-free without further controls',
        'It is a preservative added to multidose products',
      ],
      'Water for Injection is a defined pharmaceutical water grade; its use does not replace control of the full manufacturing process or finished-product requirements.',
      'assignment-june-2024-pharmaceutical-water',
    ),
    question(
      'Why must pharmaceutical water systems be controlled and monitored?',
      'To control chemical and microbiological quality throughout production, storage, and distribution',
      [
        'To make container-closure integrity testing unnecessary',
        'To remove the need for validated sterilization',
        'To ensure every formulation is isotonic',
      ],
      'Water quality can change within a system, so its production and distribution require suitable controls and monitoring.',
      'assignment-june-2024-pharmaceutical-water',
    ),
    question(
      'What should be done with the first portion of distillate during the WFI preparation process described in the sterile-products lecture?',
      'Discard it',
      [
        'Use it to rinse the final product containers',
        'Add it back after the remaining distillate is collected',
        'Store it as the sterile WFI product',
      ],
      'The lecture states that the first portion of distillate is discarded and the remainder is collected under controlled conditions.',
      'lecture-sterile-products',
    ),
    question(
      'When may a non-aqueous vehicle be considered for a parenteral formulation?',
      'When the drug has limited water solubility or is susceptible to hydrolysis',
      [
        'Whenever a product is intended for intravenous use',
        'To avoid assessing vehicle compatibility and safety',
        'Whenever the formulation must be made isotonic',
      ],
      'The lecture notes that non-aqueous vehicles may be considered for limited water solubility or susceptibility to hydrolysis, with careful compatibility and safety assessment.',
      'lecture-sterile-products',
    ),
    question(
      'Which set contains dosage forms that may be used for parenteral preparations?',
      'Solutions, suspensions, emulsions, and powders for reconstitution',
      [
        'Only compressed tablets and capsules',
        'Only topical creams and ointments',
        'Only unprocessed raw materials',
      ],
      'The sterile-products lecture lists parenteral preparations as solutions, suspensions, emulsions, or powders for reconstitution.',
      'lecture-sterile-products',
    ),
  ],
  'ophthalmic-preparations': [
    question(
      'Which quality attribute is essential for an ophthalmic preparation intended for administration to the eye?',
      'Appropriate sterility assurance for the product and its manufacturing process',
      [
        'A visibly coloured solution',
        'A high concentration of preservative in every formulation',
        'A pH identical to every patient’s tear film',
      ],
      'Ophthalmic products require appropriate sterility controls. Other formulation attributes, including preservative use and pH, depend on the product and intended use.',
      'reference-hugo-russell-ch22',
    ),
    question(
      'Why may tonicity be considered during the formulation of ophthalmic solutions?',
      'To improve ocular comfort while maintaining the product’s required quality and performance',
      [
        'To guarantee sterility',
        'To replace container-closure integrity',
        'To prevent all active ingredients from degrading',
      ],
      'Tonicity can influence comfort, but it is one of several formulation considerations and does not substitute for sterility or stability controls.',
      'course-outline-week-11',
    ),
    question(
      'Why can instilling a volume larger than the eye can retain reduce the dose available at the ocular surface?',
      'Excess solution can overflow or drain through the nasolacrimal system',
      [
        'The cornea immediately converts the excess into active drug',
        'The excess permanently increases tear production',
        'The drug becomes more concentrated as the volume increases',
      ],
      'The ophthalmic lecture notes that the eye retains only a small volume, so excess drops may be expelled or drained away.',
      'lecture-ophthalmic-products',
    ),
    question(
      'Why may a viscosity-increasing agent be included in an ophthalmic solution?',
      'To prolong contact time with the eye and potentially enhance absorption',
      [
        'To replace the need for sterility controls',
        'To make every solution isotonic without calculation',
        'To guarantee that the active ingredient cannot degrade',
      ],
      'The lecture describes viscosity enhancers as a way to increase ocular residence time.',
      'lecture-ophthalmic-products',
    ),
    question(
      'What particle-size target is stated in the lecture for ophthalmic suspensions?',
      'About 90% of particles should be smaller than 10 micrometres',
      [
        'All particles should be larger than 100 micrometres',
        'Particle size does not affect an ophthalmic suspension',
        'About 90% of particles should be larger than 1 millimetre',
      ],
      'The lecture gives an optimum suspension target of 90% of particles below 10 micrometres.',
      'lecture-ophthalmic-products',
    ),
  ],
  'ophthalmic-ointments-and-implants': [
    question(
      'Which formulation property is especially important when designing a drug implant for prolonged delivery?',
      'The material and release design must provide a suitable, controlled drug-release profile',
      [
        'The product must dissolve immediately after administration',
        'The implant should have no compatibility assessment',
        'The release rate is determined only by package colour',
      ],
      'Implant design must account for the material, drug release, compatibility, and intended duration of delivery.',
      'lecture-implants',
    ),
    question(
      'Which is a stated advantage of a drug implant?',
      'Improved patient compliance',
      [
        'The ability to stop drug delivery instantly without removal',
        'Elimination of all insertion-site reactions',
        'Removal of the need to assess release performance',
      ],
      'The implants lecture lists improved patient compliance among the advantages of implant systems.',
      'lecture-implants',
    ),
    question(
      'What is a potential disadvantage of an implant-based drug delivery system?',
      'A minor surgical procedure may be needed for insertion',
      [
        'The drug can never be released in a controlled manner',
        'Implants always require daily oral dosing',
        'The dosage form cannot provide prolonged delivery',
      ],
      'The lecture identifies the need for minor surgery as a disadvantage of implants.',
      'lecture-implants',
    ),
    question(
      'Which property is desirable for an implant material?',
      'Biocompatibility with an appropriate, controlled drug-release profile',
      [
        'Uncontrolled release and strong tissue irritation',
        'Incompatibility with the surrounding tissue',
        'Rapid degradation regardless of the intended release period',
      ],
      'The lecture lists biocompatibility and controlled release among desirable implant properties.',
      'lecture-implants',
    ),
    question(
      'What may happen if the membrane of a non-biodegradable implant ruptures?',
      'The drug may be released rapidly, causing dose dumping',
      [
        'The implant automatically becomes biodegradable',
        'The drug release stops permanently without any exposure',
        'The membrane is immediately replaced by new tissue',
      ],
      'The implants lecture warns that membrane rupture in a non-biodegradable system may cause dose dumping.',
      'lecture-implants',
    ),
    question(
      'What is an important quality consideration for a sterile ophthalmic ointment?',
      'The ointment base and process must be suitable for ocular use and the product must meet applicable sterility requirements',
      [
        'The base should always be water-free and non-sterile',
        'The product should contain visible particles',
        'The ointment can be made sterile by adding any preservative',
      ],
      'Ophthalmic ointments require suitable excipients and controlled manufacture; preservatives are not a substitute for appropriate sterility assurance.',
      'reference-hugo-russell-ch22',
    ),
  ],
  'sterilization-method-selection': [
    question(
      'A heat-sensitive solution cannot tolerate a validated terminal heat process. Which approach may be considered, subject to product and process validation?',
      'Sterilizing-grade filtration followed by aseptic processing',
      [
        'Unvalidated heating at a lower temperature',
        'Adding a preservative after filling',
        'Visual inspection without a sterilization step',
      ],
      'For suitable filterable solutions, sterilizing filtration followed by aseptic processing may be considered when terminal sterilization is unsuitable. The approach requires validation and appropriate controls.',
      'assignment-june-2024-sterilization-effects',
    ),
    question(
      'What should primarily guide the choice of sterilization method for a dosage form?',
      'The product’s formulation, materials, container system, and ability to withstand a validated process',
      [
        'The fastest available cycle regardless of product properties',
        'The method used for the previous product',
        'The intended retail price',
      ],
      'Sterilization must achieve the required assurance level while preserving product quality and compatibility with the container system.',
      'course-outline-week-5',
    ),
    question(
      'Which methods are listed as non-thermal sterilization approaches in the sterile-products lecture?',
      'Ultraviolet light and ionizing radiation',
      [
        'Steam under pressure and dry heat',
        'Boiling and hot-air drying',
        'Refrigeration and freezing',
      ],
      'The lecture distinguishes thermal methods such as dry and moist heat from non-thermal methods including UV and ionizing radiation.',
      'lecture-sterile-products',
    ),
    question(
      'What must happen after a sterile bulk solution is sterilized by filtration?',
      'The filtrate must be collected aseptically and subdivided into sterile containers',
      [
        'It can be exposed to the room environment before filling',
        'It must be mixed with unsterilized vehicle',
        'It no longer needs sterile closures',
      ],
      'The lecture describes sterile collection after filtration followed by aseptic subdivision and application of sterile closures.',
      'lecture-sterile-products',
    ),
    question(
      'When is terminal moist-heat sterilization a reasonable option?',
      'When the product and container can tolerate a validated heat process',
      [
        'For every formulation, regardless of heat sensitivity',
        'Only when the product has already been contaminated',
        'Whenever no compatibility assessment is available',
      ],
      'A sterilization process must be compatible with the formulation and packaging; terminal heat is not suitable for every product.',
      'lecture-sterile-products',
    ),
  ],
  'multidose-preservation': [
    question(
      'What is the main purpose of an antimicrobial preservative in a suitable multidose preparation?',
      'To help inhibit microbial growth that may be introduced during repeated use',
      [
        'To sterilize the product at the point of use',
        'To replace hygienic handling and suitable packaging',
        'To guarantee activity against every microorganism',
      ],
      'A compatible preservative can help control microbial growth during use, but it does not sterilize the product or replace appropriate manufacturing and use controls.',
      'reference-hugo-russell-ch17',
    ),
    question(
      'What must be considered when selecting a preservative for a formulation?',
      'Its compatibility, efficacy, safety, and performance in the finished product',
      [
        'Only its colour in the raw-material container',
        'Whether it permits the product to be manufactured without quality controls',
        'Whether it masks visible contamination',
      ],
      'Preservative suitability depends on compatibility with the formulation and packaging, safety, and demonstrated performance in the finished product.',
      'lecture-preservation',
    ),
    question(
      'How can partitioning into oil or surfactant micelles affect an antimicrobial preservative?',
      'It can reduce the unbound amount available in the aqueous phase',
      [
        'It guarantees that the preservative remains fully active',
        'It converts the preservative into a sterilizing process',
        'It prevents any interaction with formulation ingredients',
      ],
      'The preservation lecture notes that formulation phases can bind or partition preservative, leaving less unbound material in the aqueous phase.',
      'lecture-preservation',
    ),
    question(
      'Which form is associated with the activity of weak-acid preservatives in the lecture?',
      'The unionized form',
      [
        'Only the fully ionized form',
        'A form bound irreversibly to the container',
        'A form that has been converted to a surfactant micelle',
      ],
      'The lecture associates weak-acid preservative activity with unionized molecules, whose availability depends on product pH.',
      'lecture-preservation',
    ),
    question(
      'How does a preservative efficacy test assess a multidose product?',
      'It challenges the product with specified microorganisms and monitors survival or reduction over time',
      [
        'It checks only the product colour at release',
        'It confirms that the product is sterile without testing',
        'It measures the active ingredient concentration once',
      ],
      'The lecture describes challenge testing with defined organisms and monitoring microbial counts over time, commonly up to 28 days.',
      'lecture-preservation',
    ),
  ],
  'sterility-testing': [
    question(
      'When may membrane filtration be a suitable sterility-testing approach?',
      'When the product can be filtered and the method is validated for that product',
      [
        'For every formulation without method suitability testing',
        'Only when the sample is visibly contaminated',
        'When the filter is reused between unrelated samples',
      ],
      'Membrane filtration is appropriate for suitable products when the method is validated, including controls for any antimicrobial interference.',
      'cat1-topics-sterility-tests',
    ),
    question(
      'What is a key limitation of a sterility test on a finished batch?',
      'It tests a sample and cannot establish that every unit in the batch is sterile',
      [
        'It measures active ingredient potency directly',
        'It confirms the container is compatible with the product',
        'It replaces validated process controls',
      ],
      'Sterility testing samples only a portion of a batch. Sterility assurance depends on validated manufacturing controls, not on the test alone.',
      'cat1-topics-sterility-tests',
    ),
    question(
      'What is the basic principle of a culture-based sterility test?',
      'Place the sample in a suitable growth medium and look for microbial growth',
      [
        'Measure the product pH and infer sterility from it',
        'Inspect the sample colour without incubation',
        'Count visible particles and treat that as a sterility result',
      ],
      'The sterile-products lecture describes providing microorganisms with suitable medium and conditions so growth can indicate viable contamination.',
      'lecture-sterile-products',
    ),
    question(
      'What can cause a false-negative result in a direct-inoculation sterility test?',
      'Antimicrobial activity in the product may inhibit organisms in the test',
      [
        'A correctly prepared growth medium',
        'A properly controlled testing environment',
        'A clearly labelled sample container',
      ],
      'The lecture notes that inherent antibacterial activity can suppress growth and produce a false-negative direct-inoculation result.',
      'lecture-sterile-products',
    ),
    question(
      'What is a possible cause of a false-positive sterility-test result?',
      'Contamination introduced accidentally during the test',
      [
        'Using trained staff in a controlled environment',
        'Testing a representative sample from the batch',
        'Following the validated test procedure',
      ],
      'The lecture identifies inadvertent contamination during testing as a potential source of false-positive results.',
      'lecture-sterile-products',
    ),
  ],
  'pyrogen-and-endotoxin-testing': [
    question(
      'What does a bacterial endotoxin test primarily detect?',
      'Endotoxins associated with Gram-negative bacteria, within the scope and limits of the selected method',
      [
        'All possible pyrogens from every source',
        'Viable bacteria only',
        'The active ingredient concentration',
      ],
      'Bacterial endotoxin tests target endotoxins; they should not be interpreted as detecting every possible pyrogen.',
      'cat1-topics-pyrogen-tests',
    ),
    question(
      'Why is a pyrogen-control strategy needed in addition to routine sterility testing?',
      'A product may contain fever-producing pyrogenic material even when viable microorganisms are not detected',
      [
        'Pyrogens are always viable microorganisms',
        'Sterility tests measure endotoxin concentration',
        'Pyrogen controls are only needed for non-sterile products',
      ],
      'Pyrogens and viable microorganisms are distinct quality concerns. The appropriate testing and control strategy depends on the product and applicable standards.',
      'cat1-topics-pyrogen-tests',
    ),
    question(
      'What biological material is used in the Limulus amebocyte lysate (LAL) test?',
      'Lysate from horseshoe-crab amebocytes',
      [
        'Rabbit red blood cells',
        'A culture of human skin cells',
        'A suspension of Gram-positive bacteria',
      ],
      'The sterile-products lecture describes LAL as using lysate from amebocytes of the horseshoe crab.',
      'lecture-sterile-products',
    ),
    question(
      'What visible endpoint is described for a positive gel-clot LAL reaction?',
      'Formation of a firm gel after incubation with endotoxin',
      [
        'Complete evaporation of the sample',
        'A colour change caused by viable bacteria multiplying',
        'Formation of gas bubbles in the container',
      ],
      'The lecture explains that endotoxin can trigger firm gel formation in the LAL assay under the stated test conditions.',
      'lecture-sterile-products',
    ),
    question(
      'What response is measured in the rabbit pyrogen test described in the lecture?',
      'A rise in the animal temperature after administration of the test sample',
      [
        'A decrease in the sample viscosity',
        'A change in the container-closure seal',
        'A reduction in the product particle count',
      ],
      'The lecture describes the rabbit test as a biological test based on a temperature rise following administration.',
      'lecture-sterile-products',
    ),
  ],
  'product-stability-and-container-design': [
    question(
      'Why must the container-closure system be assessed for a sterile product?',
      'It must protect the product and maintain container-closure integrity throughout the intended lifecycle',
      [
        'It determines the product’s clinical indication',
        'It makes stability testing unnecessary',
        'It can compensate for an unvalidated process',
      ],
      'A suitable sterile container system protects product quality and helps maintain integrity during storage and use.',
      'course-outline-week-10',
    ),
    question(
      'Which item is an example of primary packaging for a sterile product?',
      'A vial or ampoule that directly contains the product',
      [
        'An outer shipping carton',
        'A warehouse pallet',
        'A printed course handout',
      ],
      'The sterile-products lecture lists ampoules, vials, syringes, and closures among primary packaging components.',
      'lecture-sterile-products',
    ),
    question(
      'What is the purpose of a leaker test for a sealed ampoule?',
      'To detect an incomplete seal or small opening',
      [
        'To determine the active ingredient identity',
        'To measure the product tonicity',
        'To confirm the preservative concentration',
      ],
      'The lecture describes the leaker test as a way to identify incompletely sealed ampoules.',
      'lecture-sterile-products',
    ),
    question(
      'Why are sterile product containers visually inspected against a contrasting background?',
      'To help detect visible particles and defects',
      [
        'To demonstrate that the product is pyrogen-free',
        'To replace the sterility test',
        'To calculate the amount of preservative in the product',
      ],
      'The lecture describes inspection under good lighting and contrasting backgrounds to improve detection of visible particles.',
      'lecture-sterile-products',
    ),
    question(
      'What is a potential consequence of choosing a sterilization process that is incompatible with a formulation?',
      'The process may alter the product’s stability, potency, or other quality attributes',
      [
        'The product automatically becomes isotonic',
        'The process guarantees a longer expiry date',
        'The container becomes suitable for every formulation',
      ],
      'Heat, radiation, chemicals, or other processing conditions may affect the formulation or packaging, so their compatibility must be established.',
      'assignment-june-2024-sterilization-effects',
    ),
  ],
  'isotonicity-adjustment': [
    question(
      'In a sodium-chloride-equivalent calculation, what does the E-value represent?',
      'The amount of sodium chloride osmotically equivalent to a unit mass of the substance',
      [
        'The sterilization time for the solution',
        'The preservative concentration required for every product',
        'The percentage of active ingredient absorbed',
      ],
      'The sodium-chloride equivalent relates a substance’s osmotic contribution to an equivalent mass of sodium chloride and supports tonicity calculations.',
      'course-outline-week-12',
    ),
    question(
      'Why should isotonicity adjustments be made using the full formulation rather than the active ingredient alone?',
      'Other dissolved ingredients also contribute to the solution’s osmotic properties',
      [
        'Excipients have no effect on tonicity',
        'Only the container contributes to tonicity',
        'Isotonicity is determined by the product’s colour',
      ],
      'All relevant dissolved components contribute to the formulation’s osmotic properties, so adjustment must account for the complete formula.',
      'course-outline-week-11',
    ),
    question(
      'What sodium chloride concentration is used as the isotonic reference for ophthalmic solutions in the lecture?',
      '0.9% sodium chloride',
      ['0.09% sodium chloride', '9% sodium chloride', '18% sodium chloride'],
      'The ophthalmic lecture defines isotonicity by equivalence to a 0.9% sodium chloride solution.',
      'lecture-ophthalmic-products',
    ),
    question(
      'Which type of adjustment may be used when an ophthalmic solution is hypotonic?',
      'Add a suitable tonicity-adjusting ingredient such as sodium chloride or mannitol',
      [
        'Add an antimicrobial preservative regardless of compatibility',
        'Increase the container size without changing the formulation',
        'Remove all dissolved ingredients from the solution',
      ],
      'The lecture lists sodium chloride and mannitol among ingredients used to adjust hypotonic ophthalmic solutions.',
      'lecture-ophthalmic-products',
    ),
    question(
      'What does the freezing-point-depression method use to help assess solution tonicity?',
      'The change in freezing point caused by dissolved substances',
      [
        'The colour intensity of the finished solution',
        'The number of particles visible to the naked eye',
        'The rate at which the container closure opens',
      ],
      'The course outline includes freezing-point depression as an isotonicity-adjustment topic; dissolved solutes lower a solution’s freezing point.',
      'course-outline-week-11',
    ),
  ],
};

const MIN_QUESTIONS_PER_TOPIC = 5;

const READINESS_CHECKS = [
  {
    check:
      'Restricted test-only use and deletion before production launch confirmed',
    status: 'passed',
  },
  { check: 'Course outline and weekly sequence mapped', status: 'passed' },
  {
    check: 'Aaron Rono account resolved and assigned as course instructor',
    status: 'passed',
  },
  {
    check:
      'Instructor identity confirmed against the lecturer named in the outline',
    status: 'blocked',
  },
  {
    check: 'Unredacted CAT 1 submission excluded from the upload',
    status: 'passed',
  },
  {
    check:
      'Public Drive folder reviewed and student-identifying information redacted or removed',
    status: 'blocked',
  },
  {
    check:
      'Remaining source PDFs screened for personal or confidential information',
    status: 'pending',
  },
  {
    check:
      'Distribution rights confirmed for lecture, assignment, and outline PDFs',
    status: 'pending',
  },
  {
    check:
      'Quiz answers and explanations reviewed by the responsible instructor',
    status: 'pending',
  },
  {
    check:
      'Current pharmacopeial/regulatory references added and technical content reviewed',
    status: 'pending',
  },
  {
    check: 'Drive preview and app-level open/time/completion tracking verified',
    status: 'pending',
  },
  {
    check:
      'Google Drive folder access policy reviewed before publishing a learner-facing link',
    status: 'pending',
  },
];

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

const legacyR2Key = (material: (typeof MATERIALS)[number]): string =>
  `courses/ppa-511/${String(
    'topicOrder' in material ? material.topicOrder : 0,
  ).padStart(2, '0')}-${slugify(material.filename)}`;

async function main(): Promise<void> {
  if (process.argv.includes('--expand-topic-quizzes')) {
    const { pool, prisma } = createSeedPrisma();
    try {
      const result = await prisma.$transaction(
        async (tx) => {
          const [instructor, course] = await Promise.all([
            tx.user.findUnique({
              where: { email: INSTRUCTOR_EMAIL },
              select: { id: true },
            }),
            tx.course.findUnique({
              where: { id: COURSE_ID },
              select: { id: true, createdById: true, status: true, tags: true },
            }),
          ]);
          if (
            !instructor ||
            !course ||
            course.createdById !== instructor.id ||
            course.status !== CourseStatus.published ||
            course.tags.includes('ppa511-test-seed')
          ) {
            throw new Error(
              'Refusing to expand PPA 511 quizzes: the published course identity or status does not match.',
            );
          }

          const [unit, instructorAssignment] = await Promise.all([
            tx.unit.findUnique({
              where: {
                courseId_slug: { courseId: course.id, slug: UNIT_SLUG },
              },
              select: { id: true, isPublished: true },
            }),
            tx.courseInstructor.findUnique({
              where: {
                courseId_userId: {
                  courseId: course.id,
                  userId: instructor.id,
                },
              },
              select: { userId: true },
            }),
          ]);
          if (!unit?.isPublished || !instructorAssignment) {
            throw new Error(
              'Refusing to expand PPA 511 quizzes: the published unit or instructor assignment was not found.',
            );
          }

          const topics = await tx.topic.findMany({
            where: { unitId: unit.id },
            select: {
              id: true,
              name: true,
              slug: true,
              status: true,
            },
          });
          if (topics.length !== TOPICS.length) {
            throw new Error(
              `Expected ${TOPICS.length} PPA 511 topics, found ${topics.length}.`,
            );
          }

          const topicIds = topics.map(({ id }) => id);
          const quizRecords = await tx.quiz.findMany({
            where: { unitId: unit.id, topicId: { in: topicIds } },
            select: {
              id: true,
              title: true,
              topicId: true,
              isPublished: true,
              questions: { select: { questionId: true } },
            },
          });
          const stableTags = TOPICS.flatMap((topic) =>
            TOPIC_QUIZZES[topic.slug].map(
              (_, index) => `ppa511-${topic.slug}-v1-q${index + 1}`,
            ),
          );
          const existingQuestions = await tx.question.findMany({
            where: { tags: { hasSome: stableTags } },
            select: {
              id: true,
              tags: true,
              isActive: true,
              courseId: true,
              unitId: true,
              topicIds: true,
            },
          });
          const questionByStableTag = new Map<
            string,
            (typeof existingQuestions)[number]
          >();
          for (const stableTag of stableTags) {
            const matches = existingQuestions.filter(({ tags }) =>
              tags.includes(stableTag),
            );
            if (matches.length > 1) {
              throw new Error(
                `Multiple PPA 511 questions use the stable tag ${stableTag}.`,
              );
            }
            if (matches[0]) questionByStableTag.set(stableTag, matches[0]);
          }

          const topicResults: Array<{
            topic: string;
            topicId: string;
            quizId: string;
            questionCount: number;
            questionsAdded: number;
          }> = [];
          const questionAssignments: Array<{
            questionId: string;
            quizId: string;
            order: number;
            topicSlug: string;
            topicName: string;
            spec: QuestionSpec;
          }> = [];
          let questionsAdded = 0;

          for (const topicSpec of TOPICS) {
            const topic = topics.find(({ slug }) => slug === topicSpec.slug);
            const specs = TOPIC_QUIZZES[topicSpec.slug];
            if (
              !topic ||
              topic.status !== AcademicContentStatus.published ||
              !specs ||
              specs.length < MIN_QUESTIONS_PER_TOPIC
            ) {
              throw new Error(
                `Refusing to expand quizzes: published topic or at least ${MIN_QUESTIONS_PER_TOPIC} questions are required for ${topicSpec.slug}.`,
              );
            }

            const quizMatches = quizRecords.filter(
              ({ topicId, title }) =>
                topicId === topic.id &&
                title === `PPA 511: ${topicSpec.name} Quiz`,
            );
            if (quizMatches.length !== 1 || !quizMatches[0].isPublished) {
              throw new Error(
                `Refusing to expand ${topicSpec.slug}: expected one published topical quiz.`,
              );
            }
            const quiz = quizMatches[0];
            const questionIds: string[] = [];
            let topicQuestionsAdded = 0;

            for (const [index, spec] of specs.entries()) {
              const stableTag = `ppa511-${topicSpec.slug}-v1-q${index + 1}`;
              const existingQuestion = questionByStableTag.get(stableTag);
              let questionId: string;

              if (existingQuestion) {
                if (
                  !existingQuestion.isActive ||
                  existingQuestion.courseId !== course.id ||
                  existingQuestion.unitId !== unit.id ||
                  !existingQuestion.topicIds.includes(topic.id) ||
                  existingQuestion.tags.includes('ppa511-test-seed')
                ) {
                  await tx.question.update({
                    where: { id: existingQuestion.id },
                    data: {
                      isActive: true,
                      courseId: course.id,
                      unitId: unit.id,
                      topicIds: [topic.id],
                      tags: [
                        ...new Set([
                          ...existingQuestion.tags.filter(
                            (tag) => tag !== 'ppa511-test-seed',
                          ),
                          'ppa511',
                        ]),
                      ],
                    },
                  });
                }
                questionId = existingQuestion.id;
              } else {
                const options = [...spec.distractors];
                options.splice(1, 0, spec.answer);
                const questionRecord = await tx.question.create({
                  data: {
                    text: spec.prompt,
                    type: QuestionType.multiple_choice,
                    difficulty: spec.difficulty,
                    category: QuestionCategory.pharmaceutics,
                    explanation: spec.explanation,
                    conceptsCovered: [topicSpec.name],
                    tags: ['ppa511', stableTag, spec.sourceTag],
                    points: 1,
                    isActive: true,
                    metadata: { sourceTopic: spec.sourceTag },
                    createdBy: instructor.id,
                    courseId: course.id,
                    unitId: unit.id,
                    topicIds: [topic.id],
                    options: {
                      create: options.map((text, optionOrder) => ({
                        text,
                        isCorrect: optionOrder === 1,
                        explanation:
                          optionOrder === 1 ? spec.explanation : null,
                        order: optionOrder,
                      })),
                    },
                  },
                  select: { id: true },
                });
                questionId = questionRecord.id;
                topicQuestionsAdded += 1;
                questionsAdded += 1;
              }

              questionIds.push(questionId);
              questionAssignments.push({
                questionId,
                quizId: quiz.id,
                order: index + 1,
                topicSlug: topicSpec.slug,
                topicName: topicSpec.name,
                spec,
              });
            }

            const questionCount = new Set([
              ...quiz.questions.map(({ questionId }) => questionId),
              ...questionIds,
            ]).size;
            if (questionCount < MIN_QUESTIONS_PER_TOPIC) {
              throw new Error(
                `Quiz ${quiz.id} has only ${questionCount} linked questions after expansion.`,
              );
            }

            topicResults.push({
              topic: topicSpec.slug,
              topicId: topic.id,
              quizId: quiz.id,
              questionCount,
              questionsAdded: topicQuestionsAdded,
            });
          }

          await tx.quizQuestion.createMany({
            data: await Promise.all(questionAssignments.map(async ({ quizId, questionId, order }) => ({
              quizId,
              questionId,
              questionVersionId: await ensureQuestionVersionId(tx, questionId),
              order,
            }))),
            skipDuplicates: true,
          });

          const questionIds = questionAssignments.map(
            ({ questionId }) => questionId,
          );
          const existingFlashcards = await tx.flashcard.findMany({
            where: { questionId: { in: questionIds } },
            select: { questionId: true },
          });
          const flashcardsByQuestionId = new Set(
            existingFlashcards.map(({ questionId }) => questionId),
          );
          const flashcardsToCreate = questionAssignments
            .filter(({ questionId }) => !flashcardsByQuestionId.has(questionId))
            .map(({ questionId, topicSlug, topicName, spec }) => ({
              questionId,
              front: spec.prompt,
              back: `${spec.answer}\n\n${spec.explanation}`,
              hints: [topicName],
              tags: ['ppa511', topicSlug, 'instructor-review-required'],
              difficulty: spec.difficulty,
            }));
          if (flashcardsToCreate.length > 0) {
            await tx.flashcard.createMany({
              data: flashcardsToCreate,
              skipDuplicates: true,
            });
          }

          const topicCountGroups = new Map<
            number,
            { topicIds: string[]; quizIds: string[] }
          >();
          for (const { topicId, quizId, questionCount } of topicResults) {
            const group = topicCountGroups.get(questionCount) ?? {
              topicIds: [],
              quizIds: [],
            };
            group.topicIds.push(topicId);
            group.quizIds.push(quizId);
            topicCountGroups.set(questionCount, group);
          }
          await Promise.all(
            [...topicCountGroups].map(([questionCount, group]) =>
              Promise.all([
                tx.topic.updateMany({
                  where: { id: { in: group.topicIds } },
                  data: { quizQuestionCount: questionCount },
                }),
                tx.quiz.updateMany({
                  where: { id: { in: group.quizIds } },
                  data: { questionCount },
                }),
              ]),
            ),
          );

          return {
            courseCode: COURSE_CODE,
            topicsUpdated: topicResults.length,
            questionsAdded,
            totalTopicQuizQuestions: topicResults.reduce(
              (total, topic) => total + topic.questionCount,
              0,
            ),
            topicResults: topicResults.map(
              ({ topic, questionCount, questionsAdded }) => ({
                topic,
                questionCount,
                questionsAdded,
              }),
            ),
          };
        },
        { maxWait: 10_000, timeout: 120_000 },
      );
      console.log(JSON.stringify(result, null, 2));
    } finally {
      await prisma.$disconnect();
      await pool.end();
    }
    return;
  }

  if (process.argv.includes('--remove-r2-duplicates')) {
    const bucket = requiredEnv('R2_BUCKET_NAME');
    const client = new S3Client({
      region: 'auto',
      endpoint: requiredEnv('R2_ENDPOINT'),
      credentials: {
        accessKeyId: requiredEnv('R2_ACCESS_KEY_ID'),
        secretAccessKey: requiredEnv('R2_SECRET_ACCESS_KEY'),
      },
    });
    const { pool, prisma } = createSeedPrisma();
    try {
      const instructor = await prisma.user.findUnique({
        where: { email: INSTRUCTOR_EMAIL },
        select: { id: true },
      });
      const course = await prisma.course.findUnique({
        where: { id: COURSE_ID },
        select: { id: true, createdById: true, status: true },
      });
      if (
        !instructor ||
        !course ||
        course.createdById !== instructor.id ||
        course.status !== CourseStatus.published
      ) {
        throw new Error(
          'Refusing to remove R2 copies: published PPA 511 course identity or owner does not match.',
        );
      }

      const materialIds = MATERIALS.map(({ id }) => id);
      const legacyFileIds = MATERIALS.map(({ legacyFileId }) => legacyFileId);
      const legacyFileIdSet = new Set<string>(legacyFileIds);
      const materials = await prisma.material.findMany({
        where: { courseId: course.id, id: { in: materialIds } },
        select: {
          id: true,
          metadata: true,
          fileId: true,
          previewFileId: true,
        },
      });
      if (materials.length !== MATERIALS.length) {
        throw new Error(
          `Expected ${MATERIALS.length} PPA 511 materials, found ${materials.length}.`,
        );
      }
      for (const record of materials) {
        const materialSpec = MATERIALS.find(({ id }) => id === record.id);
        const metadata =
          record.metadata &&
          typeof record.metadata === 'object' &&
          !Array.isArray(record.metadata)
            ? (record.metadata as Record<string, unknown>)
            : {};
        if (
          !materialSpec ||
          metadata.driveFileId !== materialSpec.driveFileId ||
          (record.fileId && !legacyFileIdSet.has(record.fileId)) ||
          (record.previewFileId &&
            !legacyFileIdSet.has(record.previewFileId))
        ) {
          throw new Error(
            `Refusing to remove R2 copies: material ${record.id} is not linked to its expected Drive source or legacy R2 files.`,
          );
        }
      }

      const files = await prisma.file.findMany({
        where: { id: { in: legacyFileIds } },
        select: {
          id: true,
          key: true,
          materials: { select: { id: true } },
          previewMaterials: { select: { id: true } },
        },
      });
      const expectedMaterialIds = new Set<string>(materialIds);
      for (const file of files) {
        const materialSpec = MATERIALS.find(
          ({ legacyFileId }) => legacyFileId === file.id,
        );
        if (!materialSpec || file.key !== legacyR2Key(materialSpec)) {
          throw new Error(
            `Refusing to remove unexpected R2 file record ${file.id}.`,
          );
        }
        const references = [...file.materials, ...file.previewMaterials];
        if (references.some(({ id }) => !expectedMaterialIds.has(id))) {
          throw new Error(
            `Refusing to remove R2 file ${file.id}; it is referenced outside PPA 511.`,
          );
        }
      }

      const objectKeys = MATERIALS.map(legacyR2Key);
      const existingObjectKeys: string[] = [];
      for (const key of objectKeys) {
        try {
          await client.send(
            new HeadObjectCommand({ Bucket: bucket, Key: key }),
          );
          existingObjectKeys.push(key);
        } catch (error) {
          const isNotFound =
            error instanceof Error &&
            (error.name === 'NotFound' ||
              error.name === 'NoSuchKey' ||
              (error as { $metadata?: { httpStatusCode?: number } }).$metadata
                ?.httpStatusCode === 404);
          if (!isNotFound) throw error;
        }
      }
      for (const key of existingObjectKeys) {
        await client.send(
          new DeleteObjectCommand({ Bucket: bucket, Key: key }),
        );
      }

      await prisma.$transaction(async (tx) => {
        const currentFiles = await tx.file.findMany({
          where: { id: { in: legacyFileIds } },
          select: {
            id: true,
            materials: { select: { id: true } },
            previewMaterials: { select: { id: true } },
          },
        });
        for (const file of currentFiles) {
          if (
            [...file.materials, ...file.previewMaterials].some(
              ({ id }) => !expectedMaterialIds.has(id),
            )
          ) {
            throw new Error(
              `Refusing to remove R2 file ${file.id}; a material began referencing it during cleanup.`,
            );
          }
        }
        await tx.material.updateMany({
          where: { courseId: course.id, id: { in: materialIds } },
          data: { fileId: null, previewFileId: null },
        });
        await tx.file.deleteMany({
          where: { id: { in: legacyFileIds } },
        });
      });

      console.log(
        JSON.stringify(
          {
            courseCode: COURSE_CODE,
            sourceOfTruth: 'Google Drive',
            r2ObjectsDeleted: existingObjectKeys.length,
            fileRecordsDeleted: files.length,
            materialRecordsRetained: materials.length,
          },
          null,
          2,
        ),
      );
    } finally {
      await prisma.$disconnect();
      await pool.end();
    }
    return;
  }

  if (process.argv.includes('--upload-files')) {
    const flagIndex = process.argv.indexOf('--upload-files');
    const sourceDirectoryArg = process.argv[flagIndex + 1];
    if (!sourceDirectoryArg || sourceDirectoryArg.startsWith('--')) {
      throw new Error(
        'Pass a local directory containing the eight approved PPA-511 PDFs.',
      );
    }

    const sourceDirectory = path.resolve(sourceDirectoryArg);
    const bucket = requiredEnv('R2_BUCKET_NAME');
    const client = new S3Client({
      region: 'auto',
      endpoint: requiredEnv('R2_ENDPOINT'),
      credentials: {
        accessKeyId: requiredEnv('R2_ACCESS_KEY_ID'),
        secretAccessKey: requiredEnv('R2_SECRET_ACCESS_KEY'),
      },
    });
    const { pool, prisma } = createSeedPrisma();

    try {
      const [instructor, course] = await Promise.all([
        prisma.user.findUnique({
          where: { email: INSTRUCTOR_EMAIL },
          select: { id: true },
        }),
        prisma.course.findUnique({
          where: { id: COURSE_ID },
          select: { id: true, createdById: true, status: true, tags: true },
        }),
      ]);
      if (
        !instructor ||
        !course ||
        course.createdById !== instructor.id ||
        course.status !== CourseStatus.under_review ||
        !course.tags.includes('ppa511-test-seed')
      ) {
        throw new Error(
          'Refusing to upload files unless the expected PPA-511 test course is under review.',
        );
      }

      const materials = await prisma.material.findMany({
        where: { courseId: course.id, id: { in: MATERIALS.map(({ id }) => id) } },
        select: {
          id: true,
          fileId: true,
          status: true,
          metadata: true,
          file: {
            select: { id: true, key: true, hash: true, size: true },
          },
        },
      });
      if (materials.length !== MATERIALS.length) {
        throw new Error(
          `Expected ${MATERIALS.length} PPA-511 material records, found ${materials.length}.`,
        );
      }

      let uploadedObjectCount = 0;
      let reusedObjectCount = 0;
      let newFileRecordCount = 0;
      for (const materialSpec of MATERIALS) {
        const material = materials.find(({ id }) => id === materialSpec.id);
        if (!material || material.status !== AcademicContentStatus.draft) {
          throw new Error(
            `Refusing to upload a missing or non-draft material: ${materialSpec.id}.`,
          );
        }
        const currentMetadata =
          material.metadata &&
          typeof material.metadata === 'object' &&
          !Array.isArray(material.metadata)
            ? (material.metadata as Prisma.InputJsonObject)
            : {};
        if (
          currentMetadata.unitCode !== COURSE_CODE ||
          currentMetadata.driveFileId !== materialSpec.driveFileId ||
          currentMetadata.driveFileName !== materialSpec.filename
        ) {
          throw new Error(
            `Material ${materialSpec.id} no longer matches its approved Drive source.`,
          );
        }

        const sourcePath = path.join(sourceDirectory, materialSpec.filename);
        const fileInfo = await fs.stat(sourcePath);
        if (!fileInfo.isFile() || fileInfo.size <= 0 || fileInfo.size > 50 * 1024 * 1024) {
          throw new Error(
            `Invalid PDF file or size for ${materialSpec.filename}.`,
          );
        }
        const content = await fs.readFile(sourcePath);
        if (content.subarray(0, 5).toString('ascii') !== '%PDF-') {
          throw new Error(
            `The source file is not a valid PDF: ${materialSpec.filename}.`,
          );
        }
        const hash = createHash('sha256').update(content).digest('hex');

        if (material.file && material.file.hash !== hash) {
          throw new Error(
            `Material ${materialSpec.id} already points to a different file.`,
          );
        }
        const hashMatches = material.file
          ? [material.file]
          : await prisma.file.findMany({
              where: { hash },
              select: { id: true, key: true, hash: true, size: true },
            });
        const existingFile = hashMatches.find(
          ({ key, size }) =>
            Boolean(key) &&
            !key!.startsWith('local:') &&
            size === content.length,
        );
        const safeFilename = materialSpec.filename.replace(
          /[^\w\s.-]/g,
          '',
        );
        const key =
          existingFile?.key ?? `materials/${hash}-${safeFilename}`;

        let objectPresent = false;
        try {
          const head = await client.send(
            new HeadObjectCommand({ Bucket: bucket, Key: key }),
          );
          if (head.Metadata?.sha256 && head.Metadata.sha256 !== hash) {
            throw new Error(
              `Stored object ${key} has a different SHA-256 digest.`,
            );
          }
          if (head.ContentLength === content.length) {
            objectPresent =
              Boolean(existingFile) || head.Metadata?.sha256 === hash;
          } else if (existingFile) {
            throw new Error(
              `Stored object ${key} does not match the registered file size.`,
            );
          }
        } catch (error) {
          const isNotFound =
            error instanceof Error &&
            (error.name === 'NotFound' ||
              error.name === 'NoSuchKey' ||
              (error as { $metadata?: { httpStatusCode?: number } }).$metadata
                ?.httpStatusCode === 404);
          if (!isNotFound) throw error;
        }

        if (!objectPresent) {
          await client.send(
            new PutObjectCommand({
              Bucket: bucket,
              Key: key,
              Body: content,
              ContentLength: content.length,
              ContentType: 'application/pdf',
              Metadata: {
                sha256: hash,
                'original-filename': materialSpec.filename,
                'upload-date': new Date().toISOString(),
                'user-id': instructor.id,
                source: 'ppa511-approved-drive-folder',
              },
            }),
          );
          uploadedObjectCount += 1;
        } else {
          reusedObjectCount += 1;
        }

        const fileRecord =
          existingFile ??
          (await prisma.file.create({
            data: {
              filename: materialSpec.filename,
              mimetype: 'application/pdf',
              size: content.length,
              hash,
              key,
              uploadedById: instructor.id,
            },
            select: { id: true },
          }));
        if (!existingFile) newFileRecordCount += 1;

        await prisma.material.update({
          where: { id: material.id },
          data: {
            fileId: fileRecord.id,
            metadata: {
              ...currentMetadata,
              driveFileId: null,
              driveFileName: null,
              driveMimeType: null,
              driveWebViewLink: null,
              drivePreviewFileId: null,
              sourceDriveFileId: materialSpec.driveFileId,
              sourceDriveFileName: materialSpec.filename,
              sourceDriveMimeType: 'application/pdf',
              sourceDriveWebViewLink: driveViewerUrl(
                materialSpec.driveFileId,
              ),
              sourceProvider: 'r2',
              deliveryMode: 'app-pdf',
            } satisfies Prisma.InputJsonObject,
          },
        });
      }

      console.log(
        JSON.stringify(
          {
            courseCode: COURSE_CODE,
            attachedMaterialCount: MATERIALS.length,
            uploadedObjectCount,
            reusedObjectCount,
            newFileRecordCount,
            excludedMaterial: 'PPA511 CAT 1.pdf',
            materialsRemainDraft: true,
            courseRemainsUnderReview: true,
          },
          null,
          2,
        ),
      );
    } finally {
      client.destroy();
      await prisma.$disconnect();
      await pool.end();
    }
    return;
  }

  if (process.argv.includes('--check')) {
    const topicQuestionCounts = TOPICS.map((topic) => ({
      topic: topic.slug,
      questionCount: TOPIC_QUIZZES[topic.slug]?.length ?? 0,
    }));
    const questionCount = Object.values(TOPIC_QUIZZES).reduce(
      (total, items) => total + items.length,
      0,
    );
    if (
      topicQuestionCounts.some(
        ({ questionCount: count }) => count < MIN_QUESTIONS_PER_TOPIC,
      )
    ) {
      throw new Error(
        `Every PPA 511 topic must have at least ${MIN_QUESTIONS_PER_TOPIC} quiz questions.`,
      );
    }
    console.log(
      JSON.stringify(
        {
          courseCode: COURSE_CODE,
          testDataOnly: true,
          deleteBeforeLaunch: true,
          verdict: 'GO_FOR_RESTRICTED_TESTING_ONLY',
          scheduleWeeks: WEEKLY_SCHEDULE.length,
          topicCount: TOPICS.length,
          quizCount: Object.keys(TOPIC_QUIZZES).length,
          questionCount,
          minimumQuestionsPerTopic: MIN_QUESTIONS_PER_TOPIC,
          topicQuestionCounts,
          flashcardCount: questionCount,
          materialCount: MATERIALS.length,
          readinessChecks: READINESS_CHECKS,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (process.argv.includes('--preflight')) {
    const { pool, prisma } = createSeedPrisma();
    try {
      const [course, instructor] = await Promise.all([
        prisma.course.findUnique({
          where: { code: COURSE_CODE },
          select: { title: true, status: true, tags: true },
        }),
        prisma.user.findUnique({
          where: { email: INSTRUCTOR_EMAIL },
          select: { firstName: true, lastName: true },
        }),
      ]);
      console.log(
        JSON.stringify(
          {
            existingCourse: course,
            instructorFound: Boolean(instructor),
            instructorName: instructor
              ? [instructor.firstName, instructor.lastName]
                  .filter(Boolean)
                  .join(' ')
              : null,
          },
          null,
          2,
        ),
      );
    } finally {
      await prisma.$disconnect();
      await pool.end();
    }
    return;
  }

  if (process.argv.includes('--publish-simulation')) {
    const { pool, prisma } = createSeedPrisma();
    try {
      const instructor = await prisma.user.findUnique({
        where: { email: INSTRUCTOR_EMAIL },
        select: { id: true },
      });
      const course = await prisma.course.findUnique({
        where: { code: COURSE_CODE },
        select: { id: true, createdById: true, status: true },
      });
      if (
        !instructor ||
        !course ||
        course.id !== COURSE_ID ||
        course.createdById !== instructor.id
      ) {
        throw new Error(
          'Refusing to simulate publishing: the PPA 511 course identity or owner does not match the seeded course.',
        );
      }

      const unit = await prisma.unit.findUnique({
        where: { courseId_slug: { courseId: course.id, slug: UNIT_SLUG } },
        select: { id: true, isPublished: true },
      });
      if (!unit) throw new Error(`Unit ${UNIT_SLUG} was not found.`);

      const [topicCount, materialCount, quizCount, questionCount] =
        await Promise.all([
          prisma.topic.count({ where: { unitId: unit.id } }),
          prisma.material.count({ where: { courseId: course.id } }),
          prisma.quiz.count({ where: { unitId: unit.id } }),
          prisma.question.count({
            where: { unitId: unit.id, tags: { has: 'ppa511' } },
          }),
        ]);
      const blockedChecks = READINESS_CHECKS.filter(
        ({ status }) => status !== 'passed',
      );

      console.log(
        JSON.stringify(
          {
            simulationOnly: true,
            courseCode: COURSE_CODE,
            courseStatus: course.status,
            unitPublished: unit.isPublished,
            topicCount,
            materialCount,
            quizCount,
            questionCount,
            launchReady: blockedChecks.length === 0,
            wouldPublish: blockedChecks.length === 0,
            blockedChecks,
          },
          null,
          2,
        ),
      );
    } finally {
      await prisma.$disconnect();
      await pool.end();
    }
    return;
  }

  if (process.argv.includes('--publish-confirmed')) {
    if (process.env.PPA511_PUBLISH_CONFIRM !== COURSE_CODE) {
      throw new Error(
        `Refusing to publish: set PPA511_PUBLISH_CONFIRM=${COURSE_CODE} to confirm.`,
      );
    }
    const blockedChecks = READINESS_CHECKS.filter(
      ({ status }) => status !== 'passed',
    );
    if (blockedChecks.length > 0) {
      throw new Error(
        `Refusing to publish: ${blockedChecks.length} readiness checks are not passed.`,
      );
    }

    const { pool, prisma } = createSeedPrisma();
    try {
      const result = await prisma.$transaction(
        async (tx) => {
          const instructor = await tx.user.findUnique({
            where: { email: INSTRUCTOR_EMAIL },
            select: { id: true },
          });
          if (!instructor)
            throw new Error('The configured instructor account was not found.');

          const course = await tx.course.findUnique({
            where: { code: COURSE_CODE },
            select: {
              id: true,
              createdById: true,
              description: true,
              tags: true,
            },
          });
          if (
            !course ||
            course.id !== COURSE_ID ||
            course.createdById !== instructor.id
          ) {
            throw new Error(
              'Refusing to publish: the PPA 511 course identity or owner does not match the seeded course.',
            );
          }

          const unit = await tx.unit.findUnique({
            where: { courseId_slug: { courseId: course.id, slug: UNIT_SLUG } },
            select: { id: true, description: true },
          });
          if (!unit) throw new Error(`Unit ${UNIT_SLUG} was not found.`);

          await tx.course.update({
            where: { id: course.id },
            data: {
              status: CourseStatus.published,
              description:
                course.description?.replace(
                  /^TEST DATA ONLY - delete before app launch\. /,
                  '',
                ) ?? null,
              tags: course.tags.filter((tag) => tag !== 'ppa511-test-seed'),
            },
          });
          await tx.unit.update({
            where: { id: unit.id },
            data: {
              isPublished: true,
              description:
                unit.description?.replace(
                  /^TEST DATA ONLY - delete before app launch\. /,
                  '',
                ) ?? null,
            },
          });
          const topicsUpdated = await tx.topic.updateMany({
            where: { unitId: unit.id },
            data: { status: AcademicContentStatus.published },
          });
          const materials = await tx.material.findMany({
            where: { courseId: course.id },
            select: { id: true, metadata: true },
          });
          if (materials.length !== MATERIALS.length) {
            throw new Error(
              `Expected ${MATERIALS.length} PPA 511 materials, found ${materials.length}.`,
            );
          }
          for (const materialRecord of materials) {
            const materialSpec = MATERIALS.find(
              ({ id }) => id === materialRecord.id,
            );
            if (!materialSpec) {
              throw new Error(
                `Unexpected material ${materialRecord.id} found in PPA 511.`,
              );
            }
            const currentMetadata =
              materialRecord.metadata &&
              typeof materialRecord.metadata === 'object' &&
              !Array.isArray(materialRecord.metadata)
                ? (materialRecord.metadata as Prisma.InputJsonObject)
                : {};
            await tx.material.update({
              where: { id: materialRecord.id },
              data: {
                status: AcademicContentStatus.published,
                metadata: {
                  ...currentMetadata,
                  unitCode: COURSE_CODE,
                  reviewState: 'pending-instructor-review',
                  sourceProvider: 'google-drive',
                  deliveryMode: 'drive-embed',
                  referenceMaterials: [
                    'Denyer SP, Hodges NA, Gorman SP, Gilmore BF. Hugo and Russell’s Pharmaceutical Microbiology, 8th ed., chapters 17, 21, 22, and 23.',
                    'Aulton ME, Taylor KMG. Aulton’s Pharmaceutics: The Design and Manufacture of Medicines, 5th ed.',
                  ],
                  driveFileId: materialSpec.driveFileId,
                  driveFileName: materialSpec.filename,
                  driveMimeType: 'application/pdf',
                  driveWebViewLink: driveViewerUrl(materialSpec.driveFileId),
                },
              },
            });
          }

          const quizzes = await tx.quiz.findMany({
            where: { unitId: unit.id },
            select: { id: true, description: true },
          });
          for (const quiz of quizzes) {
            await tx.quiz.update({
              where: { id: quiz.id },
              data: {
                isPublished: true,
                publishedAt: new Date(),
                description: (quiz.description ?? '')
                  .replace(/^TEST DATA ONLY\.\s*/, '')
                  .replace(/^Draft practice quiz/, 'Practice quiz'),
              },
            });
          }

          const questions = await tx.question.findMany({
            where: { unitId: unit.id, tags: { has: 'ppa511-test-seed' } },
            select: { id: true, tags: true },
          });
          for (const question of questions) {
            await tx.question.update({
              where: { id: question.id },
              data: {
                isActive: true,
                tags: question.tags.filter((tag) => tag !== 'ppa511-test-seed'),
              },
            });
          }

          return {
            courseCode: COURSE_CODE,
            status: CourseStatus.published,
            unitPublished: true,
            topicsPublished: topicsUpdated.count,
            materialsPublished: materials.length,
            quizzesPublished: quizzes.length,
            questionsActivated: questions.length,
            testMarksRemoved: true,
            instructorReviewState: 'pending',
            excludedMaterial:
              'PPA511 CAT 1.pdf (contains student-identifying information)',
          };
        },
        { maxWait: 10_000, timeout: 30_000 },
      );

      console.log(JSON.stringify(result, null, 2));
    } finally {
      await prisma.$disconnect();
      await pool.end();
    }
    return;
  }

  if (process.argv.includes('--link-drive-viewers')) {
    const { pool, prisma } = createSeedPrisma();
    try {
      const result = await prisma.$transaction(
        async (tx) => {
          const instructor = await tx.user.findUnique({
            where: { email: INSTRUCTOR_EMAIL },
            select: { id: true },
          });
          const course = await tx.course.findUnique({
            where: { id: COURSE_ID },
            select: {
              id: true,
              createdById: true,
              status: true,
              tags: true,
            },
          });
          if (
            !instructor ||
            !course ||
            course.createdById !== instructor.id ||
            course.status !== CourseStatus.published ||
            course.tags.includes('ppa511-test-seed')
          ) {
            throw new Error(
              'Refusing to link Drive viewers: the published PPA 511 course identity or status does not match.',
            );
          }

          const materials = await tx.material.findMany({
            where: {
              courseId: course.id,
              id: { in: MATERIALS.map(({ id }) => id) },
            },
            select: { id: true, status: true, metadata: true },
          });
          if (
            materials.length !== MATERIALS.length ||
            materials.some(
              ({ status }) => status !== AcademicContentStatus.published,
            )
          ) {
            throw new Error(
              `Expected ${MATERIALS.length} published PPA 511 materials before linking Drive viewers.`,
            );
          }

          for (const materialRecord of materials) {
            const materialSpec = MATERIALS.find(
              ({ id }) => id === materialRecord.id,
            );
            if (!materialSpec) {
              throw new Error(
                `Unexpected material ${materialRecord.id} found in PPA 511.`,
              );
            }
            const currentMetadata =
              materialRecord.metadata &&
              typeof materialRecord.metadata === 'object' &&
              !Array.isArray(materialRecord.metadata)
                ? (materialRecord.metadata as Prisma.InputJsonObject)
                : {};
            await tx.material.update({
              where: { id: materialRecord.id },
              data: {
                metadata: {
                  ...currentMetadata,
                  driveFileId: materialSpec.driveFileId,
                  driveFileName: materialSpec.filename,
                  driveMimeType: 'application/pdf',
                  driveWebViewLink: driveViewerUrl(materialSpec.driveFileId),
                  sourceProvider: 'google-drive',
                  deliveryMode: 'drive-embed',
                },
              },
            });
          }

          return {
            courseCode: COURSE_CODE,
            linkedMaterialCount: materials.length,
            excludedMaterial:
              'PPA511 CAT 1.pdf (contains student-identifying information)',
          };
        },
        { maxWait: 10_000, timeout: 30_000 },
      );
      console.log(JSON.stringify(result, null, 2));
    } finally {
      await prisma.$disconnect();
      await pool.end();
    }
    return;
  }

  if (process.argv.includes('--verify')) {
    const { pool, prisma } = createSeedPrisma();
    try {
      const course = await prisma.course.findUnique({
        where: { code: COURSE_CODE },
        select: { id: true, status: true, tags: true, description: true },
      });
      if (!course) throw new Error(`Course ${COURSE_CODE} was not found.`);
      if (course.id !== COURSE_ID) {
        throw new Error(
          `Course ${COURSE_CODE} does not match the PPA 511 seed identity.`,
        );
      }

      const unit = await prisma.unit.findUnique({
        where: { courseId_slug: { courseId: course.id, slug: UNIT_SLUG } },
        select: { id: true, description: true, isPublished: true },
      });
      if (!unit) throw new Error(`Unit ${UNIT_SLUG} was not found.`);

      const [instructors, topics, materials, quizzes, questions] =
        await Promise.all([
          prisma.courseInstructor.findMany({
            where: { courseId: course.id },
            select: { user: { select: { firstName: true, lastName: true } } },
          }),
          prisma.topic.findMany({
            where: { unitId: unit.id },
            select: {
              id: true,
              name: true,
              slug: true,
              status: true,
              quizQuestionCount: true,
            },
          }),
          prisma.material.findMany({
            where: { courseId: course.id },
            select: {
              id: true,
              status: true,
              metadata: true,
              fileId: true,
              previewFileId: true,
              file: { select: { key: true, size: true, hash: true } },
            },
          }),
          prisma.quiz.findMany({
            where: { unitId: unit.id },
            select: {
              id: true,
              title: true,
              description: true,
              isPublished: true,
              topicId: true,
              questionCount: true,
              questions: { select: { questionId: true } },
            },
          }),
          prisma.question.findMany({
            where: { unitId: unit.id, tags: { has: 'ppa511' } },
            select: { id: true, isActive: true, tags: true },
          }),
        ]);
      const instructorAccount = await prisma.user.findUnique({
        where: { email: INSTRUCTOR_EMAIL },
        select: {
          userRoles: {
            select: { role: { select: { name: true } } },
          },
        },
      });
      const flashcards = await prisma.flashcard.count({
        where: { questionId: { in: questions.map(({ id }) => id) } },
      });
      const topicQuizQuestionCounts = TOPICS.map((topicSpec) => {
        const topic = topics.find(({ slug }) => slug === topicSpec.slug);
        const topicQuizzes = topic
          ? quizzes.filter(({ topicId }) => topicId === topic.id)
          : [];
        return {
          topic: topicSpec.slug,
          quizCount: topicQuizzes.length,
          questionCount: topicQuizzes.reduce(
            (total, quiz) => total + quiz.questions.length,
            0,
          ),
          configuredQuestionCount: topic?.quizQuestionCount ?? null,
        };
      });

      console.log(
        JSON.stringify(
          {
            courseStatus: course.status,
            testMarksRemoved:
              !course.tags.includes('ppa511-test-seed') &&
              course.description?.startsWith('TEST DATA ONLY') !== true &&
              unit.description?.startsWith('TEST DATA ONLY') !== true &&
              quizzes.every(
                ({ description }) =>
                  !/^(TEST DATA ONLY\.|Draft practice quiz)/.test(
                    description ?? '',
                  ),
              ) &&
              questions.every(({ tags }) => !tags.includes('ppa511-test-seed')),
            coursePublished: course.status === CourseStatus.published,
            unitPublished: unit.isPublished,
            instructorNames: instructors.map(({ user }) =>
              [user.firstName, user.lastName].filter(Boolean).join(' '),
            ),
            instructorRoleNames:
              instructorAccount?.userRoles.map(({ role }) => role.name) ?? [],
            topicCount: topics.length,
            draftTopicCount: topics.filter(
              ({ status }) => status === AcademicContentStatus.draft,
            ).length,
            materialCount: materials.length,
            materialsWithDriveViewerLinks: materials.filter(
              ({ metadata }) =>
                metadata !== null &&
                typeof metadata === 'object' &&
                !Array.isArray(metadata) &&
                typeof metadata.driveWebViewLink === 'string',
            ).length,
            materialsUsingDriveEmbed: materials.filter(
              ({ metadata }) =>
                metadata !== null &&
                typeof metadata === 'object' &&
                !Array.isArray(metadata) &&
                metadata.sourceProvider === 'google-drive' &&
                metadata.deliveryMode === 'drive-embed',
            ).length,
            materialsWithR2References: materials.filter(
              ({ fileId, previewFileId }) => Boolean(fileId || previewFileId),
            ).length,
            publishedMaterialCount: materials.filter(
              ({ status }) => status === AcademicContentStatus.published,
            ).length,
            materialsWithR2Keys: materials.filter(({ file }) =>
              Boolean(file?.key && file.hash && file.size > 0),
            ).length,
            quizCount: quizzes.length,
            quizzesWithTestLabels: quizzes.filter(({ description }) =>
              /^(TEST DATA ONLY\.|Draft practice quiz)/.test(description ?? ''),
            ).length,
            unpublishedQuizCount: quizzes.filter(
              ({ isPublished }) => !isPublished,
            ).length,
            quizQuestionCount: quizzes.reduce(
              (total, quiz) => total + quiz.questions.length,
              0,
            ),
            quizQuestionCountMismatches: quizzes.filter(
              (quiz) => quiz.questionCount !== quiz.questions.length,
            ).length,
            topicQuizQuestionCounts,
            topicsBelowMinimumQuestionCount: topicQuizQuestionCounts.filter(
              ({ questionCount }) => questionCount < MIN_QUESTIONS_PER_TOPIC,
            ).length,
            questionCount: questions.length,
            inactiveQuestionCount: questions.filter(({ isActive }) => !isActive)
              .length,
            questionsWithTestMarker: questions.filter(({ tags }) =>
              tags.includes('ppa511-test-seed'),
            ).length,
            flashcardCount: flashcards,
          },
          null,
          2,
        ),
      );
    } finally {
      await prisma.$disconnect();
      await pool.end();
    }
    return;
  }

  const { pool, prisma } = createSeedPrisma();

  try {
    const instructor = await prisma.user.findUnique({
      where: { email: INSTRUCTOR_EMAIL },
      select: { id: true, firstName: true, lastName: true },
    });
    if (!instructor) {
      throw new Error(
        `Instructor account ${INSTRUCTOR_EMAIL} was not found. Run the user seed first.`,
      );
    }

    const existingCourse = await prisma.course.findUnique({
      where: { code: COURSE_CODE },
      select: { id: true, tags: true },
    });
    if (existingCourse && existingCourse.id !== COURSE_ID) {
      throw new Error(
        `Course ${COURSE_CODE} already exists with a different ID; refusing to overwrite it.`,
      );
    }

    const category = await prisma.courseCategory.upsert({
      where: { slug: 'pharmaceutics' },
      update: { name: 'Pharmaceutics', isActive: true },
      create: {
        name: 'Pharmaceutics',
        slug: 'pharmaceutics',
        description: 'Pharmaceutics and pharmaceutical product development.',
        isActive: true,
      },
    });

    const course = await prisma.course.upsert({
      where: { id: COURSE_ID },
      update: {
        name: 'Pharmaceutics V',
        title: 'Pharmaceutics V',
        description:
          'TEST DATA ONLY - delete before app launch. PPA 511: Formulation of Sterile Preparations.',
        difficulty: CourseDifficulty.intermediate,
        status: CourseStatus.under_review,
        categoryId: category.id,
        createdById: instructor.id,
        tags: [
          'pharmaceutics',
          'sterile-preparations',
          'PPA511',
          'ppa511-test-seed',
        ],
      },
      create: {
        id: COURSE_ID,
        name: 'Pharmaceutics V',
        title: 'Pharmaceutics V',
        code: COURSE_CODE,
        description:
          'TEST DATA ONLY - delete before app launch. PPA 511: Formulation of Sterile Preparations.',
        difficulty: CourseDifficulty.intermediate,
        status: CourseStatus.under_review,
        categoryId: category.id,
        createdById: instructor.id,
        tags: [
          'pharmaceutics',
          'sterile-preparations',
          'PPA511',
          'ppa511-test-seed',
        ],
      },
    });

    await prisma.courseInstructor.upsert({
      where: {
        courseId_userId: { courseId: course.id, userId: instructor.id },
      },
      update: {},
      create: { courseId: course.id, userId: instructor.id },
    });

    const unit = await prisma.unit.upsert({
      where: { courseId_slug: { courseId: course.id, slug: UNIT_SLUG } },
      update: {
        name: 'PPA 511',
        title: 'Formulation of Sterile Preparations',
        description:
          'TEST DATA ONLY - delete before app launch. Fourteen-week unit covering cleanrooms, sterile dosage forms, sterilization, preservation, testing, containers, and isotonicity.',
        content: WEEKLY_SCHEDULE.join('\n'),
        order: 1,
        learningObjectives: [...LEARNING_OUTCOMES],
        isPublished: false,
      },
      create: {
        name: 'PPA 511',
        title: 'Formulation of Sterile Preparations',
        slug: UNIT_SLUG,
        description:
          'TEST DATA ONLY - delete before app launch. Fourteen-week unit covering cleanrooms, sterile dosage forms, sterilization, preservation, testing, containers, and isotonicity.',
        content: WEEKLY_SCHEDULE.join('\n'),
        order: 1,
        learningObjectives: [...LEARNING_OUTCOMES],
        isPublished: false,
        courseId: course.id,
      },
    });

    const topicIds = new Map<number, string>();
    for (const topic of TOPICS) {
      const result = await prisma.topic.upsert({
        where: { unitId_order: { unitId: unit.id, order: topic.order } },
        update: {
          name: topic.name,
          slug: topic.slug,
          description: topic.description,
          quizQuestionCount:
            TOPIC_QUIZZES[topic.slug]?.length ?? MIN_QUESTIONS_PER_TOPIC,
          learningObjectives: topic.outcomes.map(
            (outcome) => LEARNING_OUTCOMES[outcome - 1],
          ),
          status: AcademicContentStatus.draft,
        },
        create: {
          unitId: unit.id,
          order: topic.order,
          name: topic.name,
          slug: topic.slug,
          description: topic.description,
          quizQuestionCount:
            TOPIC_QUIZZES[topic.slug]?.length ?? MIN_QUESTIONS_PER_TOPIC,
          learningObjectives: topic.outcomes.map(
            (outcome) => LEARNING_OUTCOMES[outcome - 1],
          ),
          status: AcademicContentStatus.draft,
        },
      });
      topicIds.set(topic.order, result.id);
    }

    for (const material of MATERIALS) {
      const existingMaterial = await prisma.material.findUnique({
        where: { id: material.id },
        select: { fileId: true, metadata: true },
      });
      const existingMetadata =
        existingMaterial?.metadata &&
        typeof existingMaterial.metadata === 'object' &&
        !Array.isArray(existingMaterial.metadata)
          ? (existingMaterial.metadata as Prisma.InputJsonObject)
          : {};
      const isStoredInR2 =
        Boolean(existingMaterial?.fileId) &&
        existingMetadata.sourceProvider === 'r2' &&
        existingMetadata.deliveryMode === 'app-pdf';
      const materialMetadata = {
        unitCode: COURSE_CODE,
        testData: true,
        removeBeforeProduction: true,
        reviewState: 'pending-instructor-review',
        referenceMaterials: [
          'Denyer SP, Hodges NA, Gorman SP, Gilmore BF. Hugo and Russell’s Pharmaceutical Microbiology, 8th ed., chapters 17, 21, 22, and 23.',
          'Aulton ME, Taylor KMG. Aulton’s Pharmaceutics: The Design and Manufacture of Medicines, 5th ed.',
        ],
        driveFileId: isStoredInR2 ? null : material.driveFileId,
        driveFileName: isStoredInR2 ? null : material.filename,
        driveMimeType: isStoredInR2 ? null : 'application/pdf',
        driveWebViewLink: isStoredInR2
          ? null
          : driveViewerUrl(material.driveFileId),
        ...(isStoredInR2
          ? {
              drivePreviewFileId: null,
              sourceDriveFileId: material.driveFileId,
              sourceDriveFileName: material.filename,
              sourceDriveMimeType: 'application/pdf',
              sourceDriveWebViewLink: driveViewerUrl(
                material.driveFileId,
              ),
              sourceProvider: 'r2',
              deliveryMode: 'app-pdf',
            }
          : {
              sourceProvider: 'google-drive',
              deliveryMode: 'drive-embed',
            }),
      };
      await prisma.material.upsert({
        where: { id: material.id },
        update: {
          title: material.title,
          description: material.description,
          type: MaterialType.pdf,
          status: AcademicContentStatus.draft,
          sourceCitation: material.sourceCitation,
          courseId: course.id,
          unitId: unit.id,
          topicId:
            'topicOrder' in material
              ? (topicIds.get(material.topicOrder) ?? null)
              : null,
          userId: instructor.id,
          metadata: materialMetadata,
        },
        create: {
          id: material.id,
          title: material.title,
          description: material.description,
          type: MaterialType.pdf,
          status: AcademicContentStatus.draft,
          fileId: null,
          previewFileId: null,
          sourceCitation: material.sourceCitation,
          courseId: course.id,
          unitId: unit.id,
          topicId:
            'topicOrder' in material
              ? (topicIds.get(material.topicOrder) ?? null)
              : null,
          userId: instructor.id,
          metadata: materialMetadata,
        },
      });
    }

    let quizCount = 0;
    let questionCount = 0;
    let flashcardCount = 0;
    for (const topic of TOPICS) {
      const topicId = topicIds.get(topic.order);
      if (!topicId) throw new Error(`Topic ${topic.slug} was not created.`);
      const specs = TOPIC_QUIZZES[topic.slug];
      if (!specs?.length)
        throw new Error(`Quiz questions are missing for ${topic.slug}.`);
      const title = `PPA 511: ${topic.name} Quiz`;
      const quiz = await prisma.quiz.findFirst({
        where: { unitId: unit.id, topicId, title },
        select: { id: true },
      });
      const quizRecord = quiz
        ? await prisma.quiz.update({
            where: { id: quiz.id },
            data: {
              description: `TEST DATA ONLY. Draft practice quiz for ${topic.name}. Questions are newly written from the course outline, assignment topics, and cited course references.`,
              instructions:
                'Select the single best answer. Review the explanation after each response.',
              timeLimit: 10,
              maxAttempts: 3,
              passingScore: 70,
              isPublished: false,
              publishedAt: null,
              questionCount: specs.length,
              shuffleQuestions: true,
              showResults: true,
              createdBy: instructor.id,
            },
            select: { id: true },
          })
        : await prisma.quiz.create({
            data: {
              title,
              description: `TEST DATA ONLY. Draft practice quiz for ${topic.name}. Questions are newly written from the course outline, assignment topics, and cited course references.`,
              instructions:
                'Select the single best answer. Review the explanation after each response.',
              timeLimit: 10,
              maxAttempts: 3,
              passingScore: 70,
              isPublished: false,
              questionCount: specs.length,
              shuffleQuestions: true,
              showResults: true,
              unitId: unit.id,
              topicId,
              createdBy: instructor.id,
            },
            select: { id: true },
          });
      quizCount += 1;

      const questionIds: string[] = [];
      for (const [index, spec] of specs.entries()) {
        const stableTag = `ppa511-${topic.slug}-v1-q${index + 1}`;
        let questionRecord = await prisma.question.findFirst({
          where: { tags: { has: stableTag } },
          select: { id: true },
        });

        if (!questionRecord) {
          const options = [...spec.distractors];
          options.splice(1, 0, spec.answer);
          questionRecord = await prisma.question.create({
            data: {
              text: spec.prompt,
              type: QuestionType.multiple_choice,
              difficulty: spec.difficulty,
              category: QuestionCategory.pharmaceutics,
              explanation: spec.explanation,
              conceptsCovered: [topic.name],
              tags: ['ppa511', 'ppa511-test-seed', stableTag, spec.sourceTag],
              points: 1,
              isActive: false,
              metadata: { sourceTopic: spec.sourceTag },
              createdBy: instructor.id,
              courseId: course.id,
              unitId: unit.id,
              topicIds: [topicId],
              options: {
                create: options.map((text, optionOrder) => ({
                  text,
                  isCorrect: optionOrder === 1,
                  explanation: optionOrder === 1 ? spec.explanation : null,
                  order: optionOrder,
                })),
              },
            },
            select: { id: true },
          });
          questionCount += 1;
        }

        await prisma.flashcard.upsert({
          where: { questionId: questionRecord.id },
          update: {
            front: spec.prompt,
            back: `${spec.answer}\n\n${spec.explanation}`,
            hints: [topic.name],
            tags: ['ppa511', topic.slug, 'instructor-review-required'],
            difficulty: spec.difficulty,
          },
          create: {
            questionId: questionRecord.id,
            front: spec.prompt,
            back: `${spec.answer}\n\n${spec.explanation}`,
            hints: [topic.name],
            tags: ['ppa511', topic.slug, 'instructor-review-required'],
            difficulty: spec.difficulty,
          },
        });
        flashcardCount += 1;
        questionIds.push(questionRecord.id);
      }

      const quizQuestionData: Prisma.QuizQuestionCreateManyInput[] = [];
      for (const [order, questionId] of questionIds.entries()) {
        quizQuestionData.push({
          quizId: quizRecord.id,
          questionId,
          questionVersionId: await ensureQuestionVersionId(prisma, questionId),
          order: order + 1,
        });
      }
      await prisma.quizQuestion.createMany({
        data: quizQuestionData,
        skipDuplicates: true,
      });
    }

    console.log(
      JSON.stringify(
        {
          course: { id: course.id, code: course.code, status: course.status },
          unit: { id: unit.id, slug: unit.slug, published: unit.isPublished },
          instructor:
            `${instructor.firstName ?? ''} ${instructor.lastName ?? ''}`.trim(),
          materialCount: MATERIALS.length,
          excludedMaterial: {
            filename: 'PPA511 CAT 1.pdf',
            reason:
              'Student-submitted document contains a student name and registration number; do not upload or link until appropriately redacted.',
          },
          quizzes: quizCount,
          newQuestions: questionCount,
          flashcards: flashcardCount,
          launchReady: false,
          testDataOnly: true,
          deleteBeforeLaunch: true,
          readinessChecks: READINESS_CHECKS,
        },
        null,
        2,
      ),
    );
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
