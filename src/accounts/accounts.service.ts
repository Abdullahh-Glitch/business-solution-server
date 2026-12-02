import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import * as sql from 'mssql';

import { DatabaseService } from '../database/database.service';

import { CreateAccountDto } from './dto/create-account.dto';
import { UpdateAccountDto } from './dto/update-account.dto';
import { GetAccountsDto } from './dto/get-accounts.dto';

interface GetAccountsParams extends Omit<GetAccountsDto, 'categoryId'> {
  enterpriseId: number;
  categoryId: number;
}

interface CreateAccountParams {
  enterpriseId: number;
  loginId: number;
  body: CreateAccountDto;
}

interface UpdateAccountParams {
  enterpriseId: number;
  loginId: number;
  accountId: number;
  body: UpdateAccountDto;
}

@Injectable()
export class AccountsService {
  constructor(private readonly databaseService: DatabaseService) {}

  // Fetch predefined account categories.
  async getCategories() {
    const result = await this.databaseService.connection.request().query(`
        SELECT
          Id,
          Name
        FROM dbo.AccountCategories
        WHERE Deleted = 0
        ORDER BY Id ASC
      `);

    return result.recordset;
  }
  // Get Customer ategories
  async getCustomerCategories(enterpriseId: number) {
    const result = await this.databaseService.connection
      .request()
      .input('enterpriseId', sql.Int, enterpriseId).query(`
      SELECT
        Id AS id,
        Name AS name
      FROM dbo.CustomerCategories
      WHERE EnterpriseId = @enterpriseId
        AND Deleted = 0
      ORDER BY Name ASC
    `);

    return result.recordset;
  }

  // Get Employee Categories
  async getEmployeeCategories(enterpriseId: number) {
    const result = await this.databaseService.connection
      .request()
      .input('enterpriseId', sql.Int, enterpriseId).query(`
      SELECT
        Id AS id,
        Name AS name
      FROM dbo.EmployeeCategories
      WHERE EnterpriseId = @enterpriseId
        AND Deleted = 0
      ORDER BY Name ASC
    `);

    return result.recordset;
  }

  // Get Expense Categories
async getExpenseCategories(enterpriseId: number) {
  const result = await this.databaseService.connection
    .request()
    .input('enterpriseId', sql.Int, enterpriseId).query(`
      SELECT
        Id AS id,
        Name AS name
      FROM dbo.ExpenseCategories
      WHERE EnterpriseId = @enterpriseId
        AND Deleted = 0
      ORDER BY Name ASC
    `);

  return result.recordset;
}

  // Fetch accounts with category filtering, search and pagination.
async getAccounts(params: GetAccountsParams) {
  const {
    enterpriseId,
    categoryId,
    associatedCategoryId,
    search,
    page,
    limit,
  } = params;

  const offset = (page - 1) * limit;

  const searchTerm = search?.trim() ?? '';

  const conditions = [
    'EnterpriseId = @enterpriseId',
    'Category = @categoryId',
    'Deleted = 0',
  ];

  if (associatedCategoryId !== undefined) {
    conditions.push('AssociatedCategory = @associatedCategoryId');
  }

  if (searchTerm) {
    conditions.push(`
      (
        Name LIKE @search
        OR CNICNo LIKE @search
        OR PhoneNo LIKE @search
        OR MobileNo LIKE @search
        OR IBANNo LIKE @search
        OR AccountNo LIKE @search
        OR NTNNo LIKE @search
        OR STRNNo LIKE @search
        OR ContactPerson LIKE @search
        OR CPContactNo LIKE @search
        OR CPEmailAddress LIKE @search
        OR Address LIKE @search
        OR BusinessAddress LIKE @search
        OR Remarks LIKE @search
      )
    `);
  }

  const whereClause = conditions.join(' AND ');

  const createRequest = () => {
    const request = this.databaseService.connection.request();

    request.input('enterpriseId', sql.Int, enterpriseId);
    request.input('categoryId', sql.Int, categoryId);

    if (associatedCategoryId !== undefined) {
      request.input(
        'associatedCategoryId',
        sql.Int,
        associatedCategoryId,
      );
    }

    if (searchTerm) {
      request.input('search', sql.NVarChar(202), `%${searchTerm}%`);
    }

    return request;
  };

  const countResult = await createRequest().query(`
    SELECT COUNT(1) AS totalRecords
    FROM dbo.Accounts
    WHERE ${whereClause}
  `);

  const totalRecords = countResult.recordset[0].totalRecords;

  const accountsResult = await createRequest()
    .input('offset', sql.Int, offset)
    .input('limit', sql.Int, limit)
    .query(`
      SELECT
        Id AS id,
        Category AS categoryId,
        AssociatedCategory AS associatedCategory,

        Name AS name,
        CNICNo AS cnicNo,
        PhoneNo AS phoneNo,
        MobileNo AS mobileNo,

        IBANNo AS ibanNo,
        AccountNo AS accountNo,
        NTNNo AS ntnNo,
        STRNNo AS strnNo,

        ContactPerson AS contactPerson,
        CPContactNo AS cpContactNo,
        CPEmailAddress AS cpEmailAddress,

        Address AS address,
        BusinessAddress AS businessAddress,
        CountryId AS countryId,
        Remarks AS remarks,

        AccountOB AS accountOB,
        AccountCB AS accountCB,
        CreditLimit AS creditLimit,

        PictureURL AS pictureURL,

        Inactive AS inactive,
        EntryTime AS entryTime,
        ModifiedBy AS modifiedBy,
        ModifiedTime AS modifiedTime

      FROM dbo.Accounts
      WHERE ${whereClause}

      ORDER BY
        CASE WHEN EntryTime IS NULL THEN 1 ELSE 0 END ASC,
        EntryTime DESC,
        Id DESC

      OFFSET @offset ROWS
      FETCH NEXT @limit ROWS ONLY
    `);

  const totalPages = Math.ceil(totalRecords / limit);

  return {
    data: accountsResult.recordset,
    pagination: {
      page,
      limit,
      totalRecords,
      totalPages,
      hasNextPage: page < totalPages,
      hasPreviousPage: page > 1,
    },
  };
}

  private getOptionalText(value: unknown): string | null {
    if (value === undefined || value === null || value === '') {
      return null;
    }

    if (typeof value !== 'string') {
      throw new BadRequestException('Invalid text field value');
    }

    const trimmed = value.trim();
    return trimmed || null;
  }

  private getOptionalNumber(value: unknown, fieldName: string): number | null {
    if (value === undefined || value === null || value === '') {
      return null;
    }

    const parsed = Number(value);

    if (!Number.isFinite(parsed)) {
      throw new BadRequestException(`Invalid ${fieldName}`);
    }

    return parsed;
  }

  //Create Account
async createAccount(params: CreateAccountParams) {
  const { enterpriseId, loginId, body } = params;

  const categoryId = body.categoryId;
  const name = body.name;

  // Employees must be created through the Employees module.
  if (categoryId === 3) {
    throw new BadRequestException(
      'Employees must be created through the Employees module',
    );
  }

  // Verify account category exists.
  const categoryResult = await this.databaseService.connection
    .request()
    .input('categoryId', sql.Int, categoryId)
    .query(`
      SELECT Id
      FROM dbo.AccountCategories
      WHERE Id = @categoryId
        AND Deleted = 0
    `);

  if (!categoryResult.recordset.length) {
    throw new BadRequestException('Invalid account category');
  }

  const associatedCategory = this.getOptionalNumber(
    body.associatedCategory,
    'associated category',
  );

  const openingBalance =
    this.getOptionalNumber(body.accountOB, 'opening balance') ?? 0;

  const balanceType = String(body.balanceType ?? 'DR').toUpperCase();

  if (!['DR', 'CR'].includes(balanceType)) {
    throw new BadRequestException('Balance type must be DR or CR');
  }

  const signedOpeningBalance =
    balanceType === 'CR'
      ? -Math.abs(openingBalance)
      : Math.abs(openingBalance);

  const countryId = this.getOptionalNumber(body.countryId, 'country ID');

  const inactive = body.inactive === true;

  const request = this.databaseService.connection.request();

  request.input('enterpriseId', sql.Int, enterpriseId);
  request.input('categoryId', sql.Int, categoryId);
  request.input('associatedCategory', sql.Int, associatedCategory);
  request.input('name', sql.NVarChar(200), name);

  request.input('cnicNo', sql.NVarChar(200), this.getOptionalText(body.cnicNo));
  request.input('phoneNo', sql.NVarChar(200), this.getOptionalText(body.phoneNo));
  request.input('mobileNo', sql.NVarChar(200), this.getOptionalText(body.mobileNo));
  request.input('ibanNo', sql.NVarChar(200), this.getOptionalText(body.ibanNo));
  request.input('accountNo', sql.NVarChar(200), this.getOptionalText(body.accountNo));
  request.input('ntnNo', sql.NVarChar(200), this.getOptionalText(body.ntnNo));
  request.input('strnNo', sql.NVarChar(200), this.getOptionalText(body.strnNo));

  request.input(
    'contactPerson',
    sql.NVarChar(500),
    this.getOptionalText(body.contactPerson),
  );
  request.input(
    'cpContactNo',
    sql.NVarChar(100),
    this.getOptionalText(body.cpContactNo),
  );
  request.input(
    'cpEmailAddress',
    sql.NVarChar(500),
    this.getOptionalText(body.cpEmailAddress),
  );

  request.input('address', sql.NVarChar(sql.MAX), this.getOptionalText(body.address));
  request.input(
    'businessAddress',
    sql.NVarChar(sql.MAX),
    this.getOptionalText(body.businessAddress),
  );
  request.input('countryId', sql.Int, countryId);
  request.input('remarks', sql.NVarChar(sql.MAX), this.getOptionalText(body.remarks));

  request.input('accountOB', sql.Decimal(18, 2), signedOpeningBalance);
  request.input('accountCB', sql.Decimal(18, 2), signedOpeningBalance);
  request.input(
    'creditLimit',
    sql.Decimal(18, 2),
    this.getOptionalNumber(body.creditLimit, 'credit limit'),
  );

  request.input(
    'pictureURL',
    sql.NVarChar(sql.MAX),
    this.getOptionalText(body.pictureURL),
  );

  request.input('inactive', sql.Bit, inactive);
  request.input('loginId', sql.Int, loginId);

  const result = await request.query(`
    INSERT INTO dbo.Accounts (
      EnterpriseId,
      Category,
      AssociatedCategory,
      Name,
      CNICNo,
      PhoneNo,
      MobileNo,
      IBANNo,
      AccountNo,
      NTNNo,
      STRNNo,
      ContactPerson,
      CPContactNo,
      CPEmailAddress,
      Address,
      BusinessAddress,
      CountryId,
      Remarks,
      AccountOB,
      AccountCB,
      CreditLimit,
      PictureURL,
      Inactive,
      LoginId,
      EntryTime,
      Deleted
    )
    OUTPUT INSERTED.Id AS id
    VALUES (
      @enterpriseId,
      @categoryId,
      @associatedCategory,
      @name,
      @cnicNo,
      @phoneNo,
      @mobileNo,
      @ibanNo,
      @accountNo,
      @ntnNo,
      @strnNo,
      @contactPerson,
      @cpContactNo,
      @cpEmailAddress,
      @address,
      @businessAddress,
      @countryId,
      @remarks,
      @accountOB,
      @accountCB,
      @creditLimit,
      @pictureURL,
      @inactive,
      @loginId,
      GETDATE(),
      0
    )
  `);

  return {
    message: 'Account created successfully',
    accountId: result.recordset[0].id,
  };
}

  // Update Account
async updateAccount(params: UpdateAccountParams) {
  const { enterpriseId, loginId, accountId, body } = params;

  if (!Number.isSafeInteger(accountId) || accountId < 0) {
    throw new BadRequestException('Invalid account ID');
  }

  const updates: string[] = [];
  const request = this.databaseService.connection.request();

  request.input('accountId', sql.Int, accountId);
  request.input('enterpriseId', sql.Int, enterpriseId);
  request.input('loginId', sql.Int, loginId);

  // Common helper: only add a field when it was supplied.
  const addUpdate = (
    field: keyof UpdateAccountDto,
    column: string,
    type: sql.ISqlType | sql.ISqlTypeFactoryWithNoParams,
    value: unknown,
  ) => {
    if (body[field] === undefined) return;

    const parameter = String(field);
    request.input(parameter, type, value);
    updates.push(`${column} = @${parameter}`);
  };

  // Name
  if (body.name !== undefined) {
    const name = this.getOptionalText(body.name);

    if (!name) {
      throw new BadRequestException('Account name is required');
    }

    addUpdate('name', 'Name', sql.NVarChar(200), name);
  }

  // Associated category
  if (body.associatedCategory !== undefined) {
    const associatedCategory = body.associatedCategory;

    addUpdate(
      'associatedCategory',
      'AssociatedCategory',
      sql.Int,
      associatedCategory,
    );
  }

  // Contact and identification information
  addUpdate('cnicNo', 'CNICNo', sql.NVarChar(200), this.getOptionalText(body.cnicNo));
  addUpdate('phoneNo', 'PhoneNo', sql.NVarChar(200), this.getOptionalText(body.phoneNo));
  addUpdate('mobileNo', 'MobileNo', sql.NVarChar(200), this.getOptionalText(body.mobileNo));

  addUpdate('ibanNo', 'IBANNo', sql.NVarChar(200), this.getOptionalText(body.ibanNo));
  addUpdate('accountNo', 'AccountNo', sql.NVarChar(200), this.getOptionalText(body.accountNo));
  addUpdate('ntnNo', 'NTNNo', sql.NVarChar(200), this.getOptionalText(body.ntnNo));
  addUpdate('strnNo', 'STRNNo', sql.NVarChar(200), this.getOptionalText(body.strnNo));

  // Contact person
  addUpdate('contactPerson', 'ContactPerson', sql.NVarChar(500), this.getOptionalText(body.contactPerson));
  addUpdate('cpContactNo', 'CPContactNo', sql.NVarChar(100), this.getOptionalText(body.cpContactNo));
  addUpdate('cpEmailAddress', 'CPEmailAddress', sql.NVarChar(500), this.getOptionalText(body.cpEmailAddress));

  // Address
  addUpdate('address', 'Address', sql.NVarChar(sql.MAX), this.getOptionalText(body.address));
  addUpdate('businessAddress', 'BusinessAddress', sql.NVarChar(sql.MAX), this.getOptionalText(body.businessAddress));
  addUpdate('countryId', 'CountryId', sql.Int, body.countryId ?? null);
  addUpdate('remarks', 'Remarks', sql.NVarChar(sql.MAX), this.getOptionalText(body.remarks));

  // Opening balance and current balance
  if (body.accountOB !== undefined) {
    const openingBalance = body.accountOB;

    const balanceType = String(body.balanceType ?? 'DR').toUpperCase();

    if (!['DR', 'CR'].includes(balanceType)) {
      throw new BadRequestException('Balance type must be DR or CR');
    }

    const signedOpeningBalance =
      balanceType === 'CR'
        ? -Math.abs(openingBalance)
        : Math.abs(openingBalance);

    request.input('accountOB', sql.Decimal(18, 2), signedOpeningBalance);

    updates.push('AccountOB = @accountOB');

    updates.push(`
      AccountCB =
        ISNULL(AccountCB, 0)
        - ISNULL(AccountOB, 0)
        + @accountOB
    `);
  }

  // Credit limit
  addUpdate(
    'creditLimit',
    'CreditLimit',
    sql.Decimal(18, 2),
    body.creditLimit ?? null,
  );

  // Additional information
  addUpdate(
    'pictureURL',
    'PictureURL',
    sql.NVarChar(sql.MAX),
    this.getOptionalText(body.pictureURL),
  );

  addUpdate('inactive', 'Inactive', sql.Bit, body.inactive);

  if (updates.length === 0) {
    throw new BadRequestException('No account fields provided for update');
  }

  updates.push('ModifiedBy = @loginId');
  updates.push('ModifiedTime = GETDATE()');

  const result = await request.query(`
    UPDATE dbo.Accounts
    SET
      ${updates.join(',\n      ')}
    OUTPUT INSERTED.Id AS id
    WHERE Id = @accountId
      AND EnterpriseId = @enterpriseId
      AND Deleted = 0
  `);

  if (!result.recordset.length) {
    throw new NotFoundException(
      'Account not found or you do not have permission to update it',
    );
  }

  return {
    message: 'Account updated successfully',
    accountId: result.recordset[0].id,
  };
}

}
