import { Type } from 'class-transformer';

import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsNumber,
  IsOptional,
  Min,
  ValidateNested,
} from 'class-validator';

export class PurchasePaymentDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  accountId!: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;
}

export class ConfirmPurchaseDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => PurchasePaymentDto)
  payments?: PurchasePaymentDto[] = [];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  freightPaymentAccountId?: number;
}
