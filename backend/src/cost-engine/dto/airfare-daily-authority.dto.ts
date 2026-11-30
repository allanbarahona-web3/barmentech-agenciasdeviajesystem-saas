import { Transform } from "class-transformer";
import { IsIn, IsNotEmpty, IsOptional, IsString, IsUrl, Matches, MaxLength, ValidateIf } from "class-validator";
import { ListCostComponentsDto } from "./cost-engine.dto";

const MONEY_PATTERN = /^\d+(?:\.\d{1,5})?$/;

export class RegisterAirfareDailyAuthorityDto {
  @IsString()
  @Matches(MONEY_PATTERN)
  observedAmount!: string;

  @IsOptional()
  @IsString()
  sourceReference?: string | null;

  @IsOptional()
  @IsUrl({ require_protocol: true })
  sourceUrl?: string | null;

  @IsOptional()
  @IsString()
  reason?: string | null;
}

export class OverrideAirfareDailyAuthorityDto extends RegisterAirfareDailyAuthorityDto {
  @IsString()
  @IsNotEmpty()
  overrideReason!: string;
}

export class ListAirfareDailyTasksDto extends ListCostComponentsDto {
  @IsOptional()
  @Transform(({ value }) => typeof value === "string" ? value.trim() || undefined : value)
  @IsString()
  @MaxLength(160)
  tripName?: string;

  @ValidateIf((value) => value.sourceTravelId !== undefined)
  @IsIn(["TRAVEL_PACKAGE", "INTERNAL_TRIP"])
  sourceTravelType?: "TRAVEL_PACKAGE" | "INTERNAL_TRIP";

  @ValidateIf((value) => value.sourceTravelType !== undefined)
  @Transform(({ value }) => typeof value === "string" ? value.trim() : value)
  @IsString()
  @IsNotEmpty()
  @MaxLength(191)
  sourceTravelId?: string;
}

export class ReadAirfareTravelFreshnessDto {
  @IsIn(["TRAVEL_PACKAGE", "INTERNAL_TRIP"])
  sourceTravelType!: "TRAVEL_PACKAGE" | "INTERNAL_TRIP";

  @Transform(({ value }) => typeof value === "string" ? value.trim() : value)
  @IsString()
  @IsNotEmpty()
  @MaxLength(191)
  sourceTravelId!: string;
}
