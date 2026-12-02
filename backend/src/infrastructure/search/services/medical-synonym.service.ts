import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '#infrastructure/prisma/prisma.service';

@Injectable()
export class MedicalSynonymService implements OnModuleInit {
  private readonly logger = new Logger(MedicalSynonymService.name);
  private synonymCache: {
    expiresAt: number;
    records: Array<{ term: string; synonyms: string[] }>;
  } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    const count = await this.prisma.medicalSynonym.count();
    if (count === 0) {
      this.logger.log('Seeding initial medical synonyms...');
      await this.seedInitialSynonyms();
    }
  }

  /**
   * Expands a search query with medical synonyms
   * e.g., "Heart attack" -> "Heart attack" | "Myocardial Infarction"
   * Returns both the expanded query and the list of matched terms
   */
  async expandQuery(query: string): Promise<{ expandedQuery: string; matches: string[] }> {
    const normalizedQuery = query.toLowerCase().trim();
    const matches: string[] = [];
    const records = await this.getSynonyms();
    const replacements = new Map<string, string>();

    for (const record of records) {
      const terms = [record.term, ...record.synonyms];
      const matchingTerms = terms.filter((term) =>
        new RegExp(`\\b${this.escapeRegExp(term)}\\b`, 'i').test(normalizedQuery),
      );
      if (matchingTerms.length === 0) continue;

      matches.push(record.term);
      const alternatives = terms
        .map((term) => this.toWebSearchPhrase(term))
        .filter(Boolean);
      const replacement = `(${alternatives.join(' OR ')})`;
      for (const term of matchingTerms) {
        replacements.set(term.toLowerCase(), replacement);
      }
    }

    const termsToReplace = [...replacements.keys()].sort(
      (left, right) => right.length - left.length,
    );
    if (termsToReplace.length === 0) {
      return { expandedQuery: query, matches };
    }

    const expression = new RegExp(
      `\\b(?:${termsToReplace.map((term) => this.escapeRegExp(term)).join('|')})\\b`,
      'gi',
    );
    const expandedQuery = query.replace(
      expression,
      (term) => replacements.get(term.toLowerCase()) ?? term,
    );
    return { expandedQuery, matches };
  }

  private async getSynonyms(): Promise<Array<{ term: string; synonyms: string[] }>> {
    if (this.synonymCache && this.synonymCache.expiresAt > Date.now()) {
      return this.synonymCache.records;
    }
    const records = await this.prisma.medicalSynonym.findMany({
      select: { term: true, synonyms: true },
      take: 500,
    });
    this.synonymCache = { records, expiresAt: Date.now() + 10 * 60 * 1000 };
    return records;
  }

  private escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  private toWebSearchPhrase(value: string): string {
    const phrase = value.replace(/[^\p{L}\p{N}\s-]/gu, ' ').trim().replace(/\s+/g, ' ');
    if (!phrase) return '';
    return phrase.includes(' ') || phrase.includes('-') ? `"${phrase}"` : phrase;
  }

  private async seedInitialSynonyms() {
    const initialData = [
      { term: 'Myocardial Infarction', synonyms: ['Heart Attack', 'MI'], category: 'Disease' },
      { term: 'Hypertension', synonyms: ['High Blood Pressure', 'HTN'], category: 'Disease' },
      { term: 'Diabetes Mellitus', synonyms: ['Diabetes', 'DM', 'High Sugar'], category: 'Disease' },
      { term: 'Cerebrovascular Accident', synonyms: ['Stroke', 'CVA'], category: 'Disease' },
      { term: 'Acetaminophen', synonyms: ['Paracetamol', 'Tylenol', 'Panadol'], category: 'Drug' },
      { term: 'Ibuprofen', synonyms: ['Advil', 'Motrin'], category: 'Drug' },
      { term: 'Cephalalgia', synonyms: ['Headache'], category: 'Symptom' },
      { term: 'Dyspnea', synonyms: ['Shortness of Breath', 'SOB'], category: 'Symptom' },
    ];

    for (const data of initialData) {
      await this.prisma.medicalSynonym.upsert({
        where: { term: data.term },
        create: data,
        update: {},
      });
    }
  }
}
