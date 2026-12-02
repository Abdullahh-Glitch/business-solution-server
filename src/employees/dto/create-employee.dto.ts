
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateEmployeeDto {
  // Common Account fields

  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(200)
  name!: string;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsString()
  @MaxLength(200)
  cnicNo?: string | null;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsString()
  @MaxLength(200)
  phoneNo?: string | null;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsString()
  @MaxLength(200)
  mobileNo?: string | null;

  @IsOptional()
  @IsString()
  address?: string | null;

  @IsOptional()
  @IsString()
  remarks?: string | null;

  @IsOptional()
  @Transform(({ value }) =>
    value === undefined
      ? undefined
      : value === null || value === ''
        ? null
        : Number(value),
  )
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  accountOB?: number | null;

  @IsOptional()
  @Matches(/^(DR|CR)$/)
  balanceType?: 'DR' | 'CR';

  @IsOptional()
  @IsBoolean()
  accountInactive?: boolean;

  @IsOptional()
  @Transform(({ value }) =>
    value === undefined || value === null || value === ''
      ? null
      : Number(value),
  )
  @IsInt()
  @Min(1)
  countryId?: number | null;

  @IsOptional()
  @IsString()
  pictureURL?: string | null;

  // Employee-specific fields

  @IsOptional()
  @Transform(({ value }) =>
    value === undefined || value === null || value === ''
      ? null
      : Number(value),
  )
  @IsInt()
  @Min(1)
  employeeCategoryId?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  basicSalary?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  fuelAllowance?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  mobileAllowance?: number | null;

  @IsOptional()
  @IsDateString()
  joinDate?: string | null;

  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/)
  dutyTimeIn?: string | null;

  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/)
  dutyTimeOut?: string | null;

  @IsOptional()
  @IsBoolean()
  employeeInactive?: boolean;
}
