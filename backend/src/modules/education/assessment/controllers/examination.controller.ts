import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '#modules/auth/guards/jwt-auth.guard';
import { RoleGuard } from '#common/guards/roles.guard';
import { Roles } from '#common/decorators/roles.decorator';
import { Role } from '#modules/auth/constants/role.constants';
import { UseRoleRateLimitCategory } from '#common/decorators/role-rate-limit-category.decorator';
import { ExaminationService } from '../services/examination.service';
import {
  CreateExaminationBlueprintDto,
  CreateExaminationDefinitionDto,
  UpdateExaminationDefinitionDto,
} from '#common/dto/examination.dto';

@ApiTags('Examinations')
@ApiBearerAuth()
@Controller('examinations')
@UseGuards(JwtAuthGuard)
@UseRoleRateLimitCategory('medical')
export class ExaminationController {
  constructor(private readonly examinationService: ExaminationService) {}

  @Post()
  @UseGuards(RoleGuard)
  @Roles(Role.instructor, Role.admin)
  create(@Body() dto: CreateExaminationDefinitionDto) {
    return this.examinationService.create(dto);
  }

  @Get()
  list(
    @Query('healthcareField') healthcareField?: string,
    @Query('jurisdiction') jurisdiction?: string,
    @Query('programmeId') programmeId?: string,
    @Query('progressionStage') progressionStage?: string,
    @Query('activeOnly') activeOnly?: string,
  ) {
    return this.examinationService.list({
      healthcareField,
      jurisdiction,
      programmeId,
      progressionStage,
      activeOnly: activeOnly === 'true',
    });
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.examinationService.get(id);
  }

  @Patch(':id')
  @UseGuards(RoleGuard)
  @Roles(Role.instructor, Role.admin)
  update(@Param('id') id: string, @Body() dto: UpdateExaminationDefinitionDto) {
    return this.examinationService.update(id, dto);
  }

  @Post(':id/blueprints')
  @UseGuards(RoleGuard)
  @Roles(Role.instructor, Role.admin)
  createBlueprint(
    @Param('id') id: string,
    @Body() dto: CreateExaminationBlueprintDto,
  ) {
    return this.examinationService.createBlueprint(id, dto);
  }

  @Get(':id/blueprints')
  listBlueprints(@Param('id') id: string) {
    return this.examinationService.listBlueprints(id);
  }
}
