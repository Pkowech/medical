// src/modules/search/search.module.ts
import { Global, Module } from '@nestjs/common';
import { SearchController } from './controllers/search.controller';
import { SearchService } from './services/search.service';
import { GlobalSearchSyncService } from './services/global-search-sync.service';
import { MedicalSynonymService } from './services/medical-synonym.service';
import { PrismaModule } from '#infrastructure/prisma/prisma.module';

@Global()
@Module({
  imports: [PrismaModule],
  controllers: [SearchController],
  providers: [
    SearchService,
    GlobalSearchSyncService,
    MedicalSynonymService,
  ],
  exports: [
    SearchService,
    GlobalSearchSyncService,
    MedicalSynonymService,
  ],
})
export class SearchModule {}
