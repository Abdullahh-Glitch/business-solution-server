
import { Transform, Type } from 'class-transformer';

import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export class CreateProductDto {
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty({ message: 'Product name is required' })
  @MaxLength(500)
  name!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  categoryId!: number;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsString()
  @MaxLength(500)
  sku?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  unit?: string;

  @IsOptional()
  @IsBoolean()
  isServiceProduct?: boolean;

  @ValidateIf((product) => product.isServiceProduct === true)
  @Type(() => Number)
  @IsInt({ message: 'Uses per unit must be a whole number' })
  @Min(1, {
    message: 'Uses per unit must be at least 1 for service products',
  })
  usesPerUnit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  minStock?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  salesPrice?: number;
}
