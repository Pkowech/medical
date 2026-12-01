import { Body, Controller, Post, Request, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '#modules/auth/guards/jwt-auth.guard';
import type { AuthenticatedRequest } from '#common/dto/user.dto';
import { AcademicPlanningService } from '../services/academic-planning.service';
import {
  AcademicPlanningApprovalDto,
  AcademicPlanningPreviewDto,
} from '../dto/academic-planning.dto';

@ApiTags('Academic Planning')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('academic-planning')
export class AcademicPlanningController {
  constructor(private readonly planning: AcademicPlanningService) {}

  @Post('preview')
  @ApiOperation({ summary: 'Preview a workload-aware academic plan' })
  preview(
    @Request() req: AuthenticatedRequest,
    @Body() body: AcademicPlanningPreviewDto,
  ) {
    return this.planning.preview(req.user.id, body);
  }

  @Post('approve')
  @ApiOperation({ summary: 'Approve and persist a previewed academic plan' })
  approve(
    @Request() req: AuthenticatedRequest,
    @Body() body: AcademicPlanningApprovalDto,
  ) {
    return this.planning.approve(req.user.id, body);
  }
}
