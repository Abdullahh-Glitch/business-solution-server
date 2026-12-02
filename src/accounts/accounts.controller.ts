import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
  UseGuards,
  Patch,
  Param
} from '@nestjs/common';

import type { Request } from 'express';

import { AccountsService } from './accounts.service';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedUser } from '../auth/auth.guard';

import { CreateAccountDto } from './dto/create-account.dto';
import { UpdateAccountDto } from './dto/update-account.dto';
import { GetAccountsDto } from './dto/get-accounts.dto';

type AuthenticatedRequest = Request & {
  user: AuthenticatedUser;
};

@Controller('accounts')
@UseGuards(AuthGuard)
export class AccountsController {
  constructor(private readonly accountsService: AccountsService) {}

  @Get('categories')
  getCategories() {
    return this.accountsService.getCategories();
  }

 @Get()
getAccounts(
  @Req() request: AuthenticatedRequest,
  @Query() query: GetAccountsDto,
) {
  return this.accountsService.getAccounts({
    enterpriseId: request.user.enterpriseId,
    ...query,
  });
}

  // Get Customer Categories
  @Get('customer-categories')
  getCustomerCategories(@Req() request: AuthenticatedRequest) {
    return this.accountsService.getCustomerCategories(
      request.user.enterpriseId,
    );
  }

  // Get Employee Categories
  @Get('employee-categories')
  getEmployeeCategories(@Req() request: AuthenticatedRequest) {
    return this.accountsService.getEmployeeCategories(
      request.user.enterpriseId,
    );
  }
  // Get Expense Categories
  @Get('expense-categories')
  getExpenseCategories(@Req() request: AuthenticatedRequest) {
    return this.accountsService.getExpenseCategories(request.user.enterpriseId);
  }

 @Post()
createAccount(
  @Req() request: AuthenticatedRequest,
  @Body() body: CreateAccountDto,
) {
  return this.accountsService.createAccount({
    enterpriseId: request.user.enterpriseId,
    loginId: request.user.sub,
    body,
  });
}

@Patch(':id')
updateAccount(
  @Req() request: AuthenticatedRequest,
  @Param('id') id: string,
  @Body() body: UpdateAccountDto,
) {
  const accountId = Number(id);

  if (!Number.isSafeInteger(accountId) || accountId < 0) {
    throw new BadRequestException('Invalid account ID');
  }

  return this.accountsService.updateAccount({
    enterpriseId: request.user.enterpriseId,
    loginId: request.user.sub,
    accountId,
    body,
  });
}

}
