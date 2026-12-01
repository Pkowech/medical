import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '#infrastructure/prisma/prisma.service';
import { Prisma } from '@prisma/client';
import {
  CreateExaminationBlueprintDto,
  CreateExaminationDefinitionDto,
  UpdateExaminationDefinitionDto,
} from '#common/dto/examination.dto';

@Injectable()
export class ExaminationService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateExaminationDefinitionDto) {
    const existing = await this.prisma.examinationDefinition.findUnique({
      where: { code: dto.code },
    });
    if (existing) {
      throw new BadRequestException('An examination definition with this code already exists');
    }
    return this.prisma.examinationDefinition.create({
      data: {
        code: dto.code,
        name: dto.name,
        authority: dto.authority,
        institutionId: dto.institutionId,
        healthcareField: dto.healthcareField,
        professionCadre: dto.professionCadre,
        jurisdiction: dto.jurisdiction,
        category: dto.category,
        programmeId: dto.programmeId,
        progressionStage: dto.progressionStage,
        partOrLevel: dto.partOrLevel,
        description: dto.description,
        eligibility: dto.eligibility as Prisma.InputJsonValue,
        isActive: dto.isActive ?? true,
        officialUrl: dto.officialUrl,
        metadata: dto.metadata as Prisma.InputJsonValue,
      },
    });
  }

  async list(filters: {
    healthcareField?: string;
    jurisdiction?: string;
    programmeId?: string;
    progressionStage?: string;
    activeOnly?: boolean;
  } = {}) {
    return this.prisma.examinationDefinition.findMany({
      where: {
        ...(filters.healthcareField ? { healthcareField: filters.healthcareField } : {}),
        ...(filters.jurisdiction ? { jurisdiction: filters.jurisdiction } : {}),
        ...(filters.programmeId ? { programmeId: filters.programmeId } : {}),
        ...(filters.progressionStage ? { progressionStage: filters.progressionStage } : {}),
        ...(filters.activeOnly ? { isActive: true } : {}),
      },
      include: { blueprints: true, institution: true, programme: true },
      orderBy: { name: 'asc' },
    });
  }

  async get(id: string) {
    const examination = await this.prisma.examinationDefinition.findUnique({
      where: { id },
      include: { blueprints: true, examPapers: true, institution: true, programme: true },
    });
    if (!examination) throw new NotFoundException('Examination definition not found');
    return examination;
  }

  async update(id: string, dto: UpdateExaminationDefinitionDto) {
    await this.get(id);
    return this.prisma.examinationDefinition.update({
      where: { id },
      data: {
        name: dto.name,
        authority: dto.authority,
        institutionId: dto.institutionId,
        healthcareField: dto.healthcareField,
        professionCadre: dto.professionCadre,
        jurisdiction: dto.jurisdiction,
        category: dto.category,
        programmeId: dto.programmeId,
        progressionStage: dto.progressionStage,
        partOrLevel: dto.partOrLevel,
        description: dto.description,
        eligibility: dto.eligibility as Prisma.InputJsonValue,
        isActive: dto.isActive,
        officialUrl: dto.officialUrl,
        metadata: dto.metadata as Prisma.InputJsonValue,
      },
    });
  }

  async createBlueprint(examinationId: string, dto: CreateExaminationBlueprintDto) {
    await this.get(examinationId);
    return this.prisma.examinationBlueprint.create({
      data: {
        examinationId,
        version: dto.version,
        title: dto.title,
        effectiveFrom: dto.effectiveFrom ? new Date(dto.effectiveFrom) : null,
        effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : null,
        status: dto.status ?? 'draft',
        publicationStatus: dto.publicationStatus ?? 'draft',
        provenance: dto.provenance as Prisma.InputJsonValue,
        description: dto.description,
        metadata: dto.metadata as Prisma.InputJsonValue,
        institutionId: dto.institutionId,
      },
    });
  }

  async listBlueprints(examinationId: string) {
    await this.get(examinationId);
    return this.prisma.examinationBlueprint.findMany({
      where: { examinationId },
      include: { mappings: true, examPapers: true },
      orderBy: [{ version: 'desc' }, { effectiveFrom: 'desc' }],
    });
  }
}
