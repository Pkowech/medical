import { Module } from '@nestjs/common';

// Keep case endpoints unregistered until the case and attempt models match the service lifecycle.
@Module({})
export class ClinicalCasesModule {}
