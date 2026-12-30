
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

// Product Item
export class CreateSaleProductDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  productId!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity!: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  rate!: number;
}

// Service Item
export class CreateSaleServiceDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  serviceId!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  employeeId!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity!: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  rate!: number;
}

// Sales Invoice
export class CreateSaleDto {
  @IsOptional()
  @IsDateString()
  invoiceDate?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  customerId!: number;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateSaleProductDto)
  products!: CreateSaleProductDto[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateSaleServiceDto)
  services!: CreateSaleServiceDto[];

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  discount?: number = 0;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(4000)
  remarks?: string;
}
