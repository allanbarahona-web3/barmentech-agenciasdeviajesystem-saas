import { Module } from "@nestjs/common";
import { CostEngineController } from "./cost-engine.controller";
import { CostEngineRepository } from "./cost-engine.repository";
import { CostEngineService } from "./cost-engine.service";
import { StorageModule } from "../storage/storage.module";
import { CostEvidenceService } from "./cost-evidence.service";
import { TravelCostingProjectResolverService } from "./travel-costing-project-resolver.service";
import { AirfareDailyAuthorityController } from "./airfare-daily-authority.controller";
import { AirfareDailyAuthorityService } from "./airfare-daily-authority.service";
import { TenantBusinessDateResolver } from "./tenant-business-date.resolver";
import { CostingProjectCurrentCostReader } from "./costing-project-current-cost-reader";
import { JobDispatcherModule } from "../infrastructure/job-dispatcher";
import { TravelPackageCostComponentOperationsIntakeProducer } from "./travel-package-cost-component-operations-intake.producer";

@Module({
  imports: [StorageModule, JobDispatcherModule],
  controllers: [CostEngineController, AirfareDailyAuthorityController],
  providers: [CostEngineRepository, CostEngineService, CostEvidenceService, TravelCostingProjectResolverService, AirfareDailyAuthorityService, TenantBusinessDateResolver, CostingProjectCurrentCostReader, TravelPackageCostComponentOperationsIntakeProducer],
  exports: [CostEngineService, CostEvidenceService, CostingProjectCurrentCostReader, TravelPackageCostComponentOperationsIntakeProducer, AirfareDailyAuthorityService],
})
export class CostEngineModule {}
