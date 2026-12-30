
import { Type } from 'class-transformer';

import {
  ArrayMinSize,
  IsArray,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class ConfirmSalePaymentDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  accountId!: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;
}

export class ConfirmSaleDto {
  @IsArray()
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => ConfirmSalePaymentDto)
  payments?: ConfirmSalePaymentDto[] = [];

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  discount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  remarks?: string;
}
