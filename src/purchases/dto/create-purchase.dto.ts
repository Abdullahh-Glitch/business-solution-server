
import { Transform, Type } from 'class-transformer';

import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class CreatePurchaseItemDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  productId!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  boxes!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  pieces!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  totalPieces!: number;

  // Original rate per box entered by the user.
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  rate!: number;
}

export class CreatePurchaseDto {
  @IsOptional()
  @IsDateString()
  invoiceDate!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  supplierId!: number;

  @IsArray()
  @ArrayMinSize(1, {
    message: 'At least one purchase item is required',
  })
  @ValidateNested({ each: true })
  @Type(() => CreatePurchaseItemDto)
  items!: CreatePurchaseItemDto[];

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  discount?: number = 0;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  fare?: number = 0;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  fareAccountId?: number;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(4000)
  remarks?: string;
}
