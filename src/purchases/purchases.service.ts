import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import * as sql from 'mssql';

import { DatabaseService } from '../database/database.service';

import { CreatePurchaseDto } from './dto/create-purchase.dto';
import { UpdatePurchaseDto } from './dto/update-purchase.dto';
import { GetPurchasesDto } from './dto/get-purchases.dto';
import { ConfirmPurchaseDto } from './dto/confirm-purchase.dto';

@Injectable()
export class PurchasesService {
  constructor(private readonly databaseService: DatabaseService) {}

  async createPurchase({
    enterpriseId,
    loginId,
    body,
  }: {
    enterpriseId: number;
    loginId: number;
    body: CreatePurchaseDto;
  }) {
    const transaction = new sql.Transaction(this.databaseService.connection);

    try {
      await transaction.begin();

      const subtotal = body.items.reduce((sum, item) => {
        const quantity = item.boxes * item.totalPieces + item.pieces;

        if (quantity <= 0) {
          throw new BadRequestException(
            'Each purchase item must have a quantity greater than zero',
          );
        }

        return (
          sum +
          item.boxes * item.rate +
          (item.rate / item.totalPieces) * item.pieces
        );
      }, 0);

      const discount = body.discount ?? 0;
      const fare = body.fare ?? 0;
      const grandTotal = Math.max(0, subtotal - discount + fare);

      // Validate supplier when one is provided.
      if (body.supplierId) {
        const supplierResult = await new sql.Request(transaction)
          .input('enterpriseId', sql.Int, enterpriseId)
          .input('supplierId', sql.Int, body.supplierId).query(`
            SELECT Id
            FROM dbo.Accounts
            WHERE EnterpriseId = @enterpriseId
              AND Id = @supplierId
              AND Category = 2
              AND Inactive = 0
              AND Deleted = 0
          `);

        if (!supplierResult.recordset.length) {
          throw new BadRequestException('Invalid or inactive supplier account');
        }
      }

      // Create the purchase draft.
      const invoiceResult = await new sql.Request(transaction)
        .input('enterpriseId', sql.Int, enterpriseId)
        .input('invoiceDate', sql.DateTime, body.invoiceDate ?? null)
        .input('supplierId', sql.Int, body.supplierId ?? null)
        .input('subtotal', sql.Decimal(18, 2), subtotal)
        .input('fare', sql.Decimal(18, 2), fare)
        .input('discount', sql.Decimal(18, 2), discount)
        .input('grandTotal', sql.Decimal(18, 2), grandTotal)
        .input('remarks', sql.NVarChar(sql.MAX), body.remarks ?? null)
        .input('loginId', sql.Int, loginId).query(`
          INSERT INTO dbo.Invoices (
            EnterpriseId,
            InvoiceCategoryId,
            EDate,
            AccountId,
            SubTotal,
            Fare,
            TotalDiscount,
            GrandTotal,
            PaidAmount,
            Balance,
            Remarks,
            IsReturn,
            IsOrder,
            IsDraft,
            EmployeeId,
            AddedAt,
            AddedBy,
            Deleted
          )
          OUTPUT INSERTED.Id
          VALUES (
            @enterpriseId,
            1,
            @invoiceDate,
            @supplierId,
            @subtotal,
            @fare,
            @discount,
            @grandTotal,
            0,
            @grandTotal,
            @remarks,
            0,
            0,
            @loginId,
            1,
            GETDATE(),
            @loginId,
            0
          )
        `);

      const invoiceId = invoiceResult.recordset[0].Id;

      // Save purchase items.
      for (let index = 0; index < body.items.length; index++) {
        const item = body.items[index];
        const quantity = item.boxes * item.totalPieces + item.pieces;

        const originalRatePerPiece = item.rate / item.totalPieces;

        const totalRate =
          item.boxes * item.rate + (item.rate / item.totalPieces) * item.pieces;

        // Verify that the product belongs to this enterprise.
        const productResult = await new sql.Request(transaction)
          .input('enterpriseId', sql.Int, enterpriseId)
          .input('productId', sql.Int, item.productId).query(`
            SELECT Id
            FROM dbo.Products
            WHERE EnterpriseId = @enterpriseId
              AND Id = @productId
              AND IsServiceProduct = 0
              AND Deleted = 0
          `);

        if (!productResult.recordset.length) {
          throw new BadRequestException(
            `Invalid purchase product: ${item.productId}`,
          );
        }

        await new sql.Request(transaction)
          .input('enterpriseId', sql.Int, enterpriseId)
          .input('invoiceId', sql.Int, invoiceId)
          .input('sr', sql.Int, index + 1)
          .input('productId', sql.Int, item.productId)
          .input('boxes', sql.Int, item.boxes)
          .input('pieces', sql.Int, item.pieces)
          .input('totalPieces', sql.Int, item.totalPieces)
          .input('ratePerUnitO', sql.Decimal(10, 2), originalRatePerPiece)
          .input('ratePerUnitC', sql.Decimal(10, 2), originalRatePerPiece)
          .input('qty', sql.Int, quantity)
          .input('totalRate', sql.Decimal(10, 2), totalRate)
          .input('discount', sql.Decimal(10, 2), 0)
          .input('loginId', sql.Int, loginId).query(`
            INSERT INTO dbo.PurchaseItems (
              EnterpriseId,
              InvoiceId,
              Sr,
              ProductId,
              Boxes,
              Pieces,
              TotalPieces,
              RatePerUnitO,
              RatePerUnitC,
              Qty,
              TotalRate,
              Discount,
              AddedAt,
              AddedBy,
              Deleted
            )
            VALUES (
              @enterpriseId,
              @invoiceId,
              @sr,
              @productId,
              @boxes,
              @pieces,
              @totalPieces,
              @ratePerUnitO,
              @ratePerUnitC,
              @qty,
              @totalRate,
              @discount,
              GETDATE(),
              @loginId,
              0
            )
          `);
      }

      await transaction.commit();

      return {
        message: 'Purchase draft saved successfully',
        invoiceId,
        isDraft: true,
      };
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async getPurchases({
    enterpriseId,
    query,
  }: {
    enterpriseId: number;
    query: GetPurchasesDto;
  }) {
    const page = query.page || 1;
    const limit = query.limit || 10;
    const offset = (page - 1) * limit;
    const search = query.search?.trim() || '';
    const status = query.status || 'all';

    const request = this.databaseService.connection.request();

    request.input('enterpriseId', sql.Int, enterpriseId);
    request.input('offset', sql.Int, offset);
    request.input('limit', sql.Int, limit);
    request.input('search', sql.NVarChar(500), `%${search}%`);
    request.input('status', sql.VarChar(20), status);

    const result = await request.query(`
      SELECT
        i.Id AS invoiceId,
        i.EDate AS invoiceDate,
        i.AccountId AS supplierId,
        a.Name AS supplierName,
        i.SubTotal AS subtotal,
        i.Fare AS fare,
        i.TotalDiscount AS discount,
        i.GrandTotal AS grandTotal,
        i.PaidAmount AS paidAmount,
        i.Balance AS balance,
        i.Remarks AS remarks,
        i.IsDraft AS isDraft,
        i.AddedAt AS addedAt,
        COUNT(*) OVER() AS totalRecords
      FROM dbo.Invoices i
      LEFT JOIN dbo.Accounts a
        ON a.Id = i.AccountId
        AND a.EnterpriseId = i.EnterpriseId
      WHERE
        i.EnterpriseId = @enterpriseId
        AND i.InvoiceCategoryId = 1
        AND i.IsReturn = 0
        AND i.IsOrder = 0
        AND i.Deleted = 0
        AND (
          @status = 'all'
          OR (@status = 'draft' AND i.IsDraft = 1)
          OR (@status = 'confirmed' AND i.IsDraft = 0)
        )
        AND (
          @search = '%%'
          OR CAST(i.Id AS NVARCHAR(50)) LIKE @search
          OR a.Name LIKE @search
        )
      ORDER BY i.Id DESC
      OFFSET @offset ROWS
      FETCH NEXT @limit ROWS ONLY;
    `);

    const totalRecords =
      result.recordset.length > 0 ? result.recordset[0].totalRecords : 0;

    return {
      data: result.recordset.map(({ totalRecords, ...invoice }) => invoice),
      pagination: {
        page,
        limit,
        totalRecords,
        totalPages: Math.ceil(totalRecords / limit),
      },
    };
  }

  async getPurchase({
    enterpriseId,
    purchaseId,
  }: {
    enterpriseId: number;
    purchaseId: number;
  }) {
    const invoiceResult = await this.databaseService.connection
      .request()
      .input('enterpriseId', sql.Int, enterpriseId)
      .input('purchaseId', sql.Int, purchaseId).query(`
        SELECT
          i.Id AS invoiceId,
          i.EDate AS invoiceDate,
          i.AccountId AS supplierId,
          a.Name AS supplierName,
          i.SubTotal AS subtotal,
          i.Fare AS fare,
          i.TotalDiscount AS discount,
          i.GrandTotal AS grandTotal,
          i.PaidAmount AS paidAmount,
          i.Balance AS balance,
          i.Remarks AS remarks,
          i.IsDraft AS isDraft,
          i.AddedAt AS addedAt,
          i.UpdatedAt AS updatedAt
        FROM dbo.Invoices i
        LEFT JOIN dbo.Accounts a
          ON a.Id = i.AccountId
          AND a.EnterpriseId = i.EnterpriseId
        WHERE
          i.EnterpriseId = @enterpriseId
          AND i.Id = @purchaseId
          AND i.InvoiceCategoryId = 1
          AND i.IsReturn = 0
          AND i.IsOrder = 0
          AND i.Deleted = 0
      `);

    if (!invoiceResult.recordset.length) {
      throw new NotFoundException('Purchase invoice not found');
    }

    const itemsResult = await this.databaseService.connection
      .request()
      .input('enterpriseId', sql.Int, enterpriseId)
      .input('invoiceId', sql.Int, purchaseId).query(`
        SELECT
          pi.Id AS id,
          pi.Sr AS sr,
          pi.ProductId AS productId,
          p.Name AS productName,
          p.SKU AS sku,
          p.Unit AS unit,
          pi.Boxes AS boxes,
          pi.Pieces AS pieces,
          pi.TotalPieces AS totalPieces,
          pi.RatePerUnitO AS ratePerUnitO,
          pi.RatePerUnitC AS ratePerUnitC,
          pi.Qty AS quantity,
          pi.TotalRate AS totalRate,
          pi.Discount AS discount
        FROM dbo.PurchaseItems pi
        INNER JOIN dbo.Products p
          ON p.Id = pi.ProductId
          AND p.EnterpriseId = pi.EnterpriseId
        WHERE
          pi.EnterpriseId = @enterpriseId
          AND pi.InvoiceId = @invoiceId
          AND pi.Deleted = 0
        ORDER BY pi.Sr ASC, pi.Id ASC
      `);

    return {
      ...invoiceResult.recordset[0],
      items: itemsResult.recordset.map((item) => ({
        ...item,
        rate:
          Number(item.quantity) > 0
            ? (Number(item.totalRate) * Number(item.totalPieces)) /
              Number(item.quantity)
            : 0,
        total: Number(item.totalRate),
      })),
    };
  }

  async updatePurchase({
    enterpriseId,
    updatedBy,
    purchaseId,
    body,
  }: {
    enterpriseId: number;
    updatedBy: number;
    purchaseId: number;
    body: UpdatePurchaseDto;
  }) {
    const transaction = new sql.Transaction(this.databaseService.connection);

    try {
      await transaction.begin();

      const existingResult = await new sql.Request(transaction)
        .input('enterpriseId', sql.Int, enterpriseId)
        .input('purchaseId', sql.Int, purchaseId).query(`
          SELECT
            Id,
            SubTotal,
            Fare,
            TotalDiscount
          FROM dbo.Invoices
          WHERE EnterpriseId = @enterpriseId
            AND Id = @purchaseId
            AND InvoiceCategoryId = 1
            AND IsReturn = 0
            AND IsOrder = 0
            AND Deleted = 0
            AND IsDraft = 1
        `);

      if (!existingResult.recordset.length) {
        throw new NotFoundException(
          'Purchase draft not found or it has already been confirmed',
        );
      }

      const existing = existingResult.recordset[0];

      // Validate supplier if supplied.
      if (body.supplierId !== undefined) {
        const supplierResult = await new sql.Request(transaction)
          .input('enterpriseId', sql.Int, enterpriseId)
          .input('supplierId', sql.Int, body.supplierId).query(`
            SELECT Id
            FROM dbo.Accounts
            WHERE EnterpriseId = @enterpriseId
              AND Id = @supplierId
              AND Category = 2
              AND Inactive = 0
              AND Deleted = 0
          `);

        if (!supplierResult.recordset.length) {
          throw new BadRequestException('Invalid or inactive supplier account');
        }
      }

      let subtotal = Number(existing.SubTotal ?? 0);

      // Replace items only when the request includes them.
      if (body.items !== undefined) {
        if (!body.items.length) {
          throw new BadRequestException(
            'At least one purchase item is required',
          );
        }

        subtotal = 0;

        await new sql.Request(transaction)
          .input('enterpriseId', sql.Int, enterpriseId)
          .input('invoiceId', sql.Int, purchaseId)
          .input('updatedBy', sql.Int, updatedBy).query(`
    UPDATE dbo.PurchaseItems
    SET Deleted = 1,
        UpdatedAt = GETDATE(),
        UpdatedBy = @updatedBy
    WHERE EnterpriseId = @enterpriseId
      AND InvoiceId = @invoiceId
      AND Deleted = 0
  `);

        for (let index = 0; index < body.items.length; index++) {
          const item = body.items[index];

          const quantity = item.boxes * item.totalPieces + item.pieces;

          if (quantity <= 0) {
            throw new BadRequestException(
              'Each purchase item must have a quantity greater than zero',
            );
          }

          const productResult = await new sql.Request(transaction)
            .input('enterpriseId', sql.Int, enterpriseId)
            .input('productId', sql.Int, item.productId).query(`
              SELECT Id
              FROM dbo.Products
              WHERE EnterpriseId = @enterpriseId
                AND Id = @productId
                AND IsServiceProduct = 0
                AND Deleted = 0
            `);

          if (!productResult.recordset.length) {
            throw new BadRequestException(
              `Invalid purchase product: ${item.productId}`,
            );
          }

          const originalRatePerPiece = item.rate / item.totalPieces;

          const totalRate =
            item.boxes * item.rate +
            (item.rate / item.totalPieces) * item.pieces;

          subtotal += totalRate;

          await new sql.Request(transaction)
            .input('enterpriseId', sql.Int, enterpriseId)
            .input('invoiceId', sql.Int, purchaseId)
            .input('sr', sql.Int, index + 1)
            .input('productId', sql.Int, item.productId)
            .input('boxes', sql.Int, item.boxes)
            .input('pieces', sql.Int, item.pieces)
            .input('totalPieces', sql.Int, item.totalPieces)
            .input('ratePerUnitO', sql.Decimal(10, 2), originalRatePerPiece)
            .input('ratePerUnitC', sql.Decimal(10, 2), originalRatePerPiece)
            .input('qty', sql.Int, quantity)
            .input('totalRate', sql.Decimal(10, 2), totalRate)
            .input('discount', sql.Decimal(10, 2), 0)
            .input('updatedBy', sql.Int, updatedBy).query(`
              INSERT INTO dbo.PurchaseItems (
                EnterpriseId,
                InvoiceId,
                Sr,
                ProductId,
                Boxes,
                Pieces,
                TotalPieces,
                RatePerUnitO,
                RatePerUnitC,
                Qty,
                TotalRate,
                Discount,
                AddedBy,
                Deleted
              )
              VALUES (
                @enterpriseId,
                @invoiceId,
                @sr,
                @productId,
                @boxes,
                @pieces,
                @totalPieces,
                @ratePerUnitO,
                @ratePerUnitC,
                @qty,
                @totalRate,
                @discount,
                @updatedBy,
                0
              )
            `);
        }
      }

      const fare = body.fare ?? Number(existing.Fare ?? 0);
      const discount = body.discount ?? Number(existing.TotalDiscount ?? 0);

      const grandTotal = Math.max(0, subtotal - discount + fare);

      await new sql.Request(transaction)
        .input('enterpriseId', sql.Int, enterpriseId)
        .input('purchaseId', sql.Int, purchaseId)
        .input('invoiceDate', sql.DateTime, body.invoiceDate ?? null)
        .input('hasInvoiceDate', sql.Bit, body.invoiceDate !== undefined)
        .input('supplierId', sql.Int, body.supplierId ?? null)
        .input('hasSupplierId', sql.Bit, body.supplierId !== undefined)
        .input('subtotal', sql.Decimal(18, 2), subtotal)
        .input('fare', sql.Decimal(18, 2), fare)
        .input('discount', sql.Decimal(18, 2), discount)
        .input('grandTotal', sql.Decimal(18, 2), grandTotal)
        .input('remarks', sql.NVarChar(sql.MAX), body.remarks ?? null)
        .input('hasRemarks', sql.Bit, body.remarks !== undefined)
        .input('updatedBy', sql.Int, updatedBy).query(`
          UPDATE dbo.Invoices
          SET
            EDate = CASE
              WHEN @hasInvoiceDate = 1 THEN @invoiceDate
              ELSE EDate
            END,
            AccountId = CASE
              WHEN @hasSupplierId = 1 THEN @supplierId
              ELSE AccountId
            END,
            SubTotal = @subtotal,
            Fare = @fare,
            TotalDiscount = @discount,
            GrandTotal = @grandTotal,
            Balance = @grandTotal - PaidAmount,
            Remarks = CASE
              WHEN @hasRemarks = 1 THEN @remarks
              ELSE Remarks
            END,
            UpdatedAt = GETDATE(),
            UpdatedBy = @updatedBy
          WHERE EnterpriseId = @enterpriseId
            AND Id = @purchaseId
            AND IsDraft = 1
            AND Deleted = 0
        `);

      await transaction.commit();

      return {
        message: 'Purchase draft updated successfully',
        invoiceId: purchaseId,
        isDraft: true,
      };
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async confirmPurchase({
    enterpriseId,
    loginId,
    purchaseId,
    body,
  }: {
    enterpriseId: number;
    loginId: number;
    purchaseId: number;
    body: ConfirmPurchaseDto;
  }) {
    const pool = this.databaseService.connection;
    const dbTransaction = new sql.Transaction(pool);

    await dbTransaction.begin();

    try {
      // 1. Get the draft purchase invoice
      const invoiceResult = await new sql.Request(dbTransaction)
        .input('EnterpriseId', sql.Int, enterpriseId)
        .input('PurchaseId', sql.Int, purchaseId).query(`
          SELECT
  Id,
  EnterpriseId,
  AccountId,
  Fare,
  TotalDiscount,
  GrandTotal,
  IsDraft,
  IsReturn,
  IsOrder
FROM Invoices WITH (UPDLOCK, HOLDLOCK)
WHERE Id = @PurchaseId
  AND EnterpriseId = @EnterpriseId
  AND InvoiceCategoryId = 1
  AND IsReturn = 0
  AND IsOrder = 0
  AND Deleted = 0
  AND IsDraft = 1
      `);

      if (invoiceResult.recordset.length === 0) {
        throw new NotFoundException(
          'Draft purchase invoice not found or already confirmed.',
        );
      }

      const invoice = invoiceResult.recordset[0];

      const fare = Number(invoice.Fare);

      console.log('Invoice Fare:', invoice.Fare);
      console.log('Converted Fare:', Number(invoice.Fare));

      if (!Number.isFinite(fare) || fare < 0) {
        throw new BadRequestException(
          'Purchase freight must be a valid non-negative amount.',
        );
      }

      // 2. Validate freight payment account when freight exists
      if (fare > 0 && !body.freightPaymentAccountId) {
        throw new BadRequestException(
          'Freight payment account is required when freight is greater than zero.',
        );
      }

      // 3. Get purchase items
      const itemsResult = await new sql.Request(dbTransaction)
        .input('EnterpriseId', sql.Int, enterpriseId)
        .input('PurchaseId', sql.Int, purchaseId).query(`
        SELECT *
        FROM PurchaseItems
        WHERE EnterpriseId = @EnterpriseId
          AND InvoiceId = @PurchaseId
          AND Deleted = 0
      `);

      if (itemsResult.recordset.length === 0) {
        throw new BadRequestException(
          'Purchase must contain at least one item.',
        );
      }

      // 4. Validate supplier account
      const supplierResult = await new sql.Request(dbTransaction)
        .input('EnterpriseId', sql.Int, enterpriseId)
        .input('SupplierId', sql.Int, invoice.AccountId).query(`
    SELECT Id
    FROM Accounts
    WHERE EnterpriseId = @EnterpriseId
      AND Id = @SupplierId
      AND Category = 2
      AND Inactive = 0
      AND Deleted = 0
  `);

      if (supplierResult.recordset.length === 0) {
        throw new BadRequestException(
          'Valid active supplier account not found.',
        );
      }

      // 5. Validate freight payment account
      //   let freightPaymentAccountId: number | null = null;

      //   if (fare > 0) {
      //     freightPaymentAccountId = Number(body.freightPaymentAccountId);

      //     const freightAccountResult = await new sql.Request(dbTransaction)
      //       .input('EnterpriseId', sql.Int, enterpriseId)
      //       .input('AccountId', sql.Int, freightPaymentAccountId).query(`
      //   SELECT Id
      //   FROM Accounts
      //   WHERE EnterpriseId = @EnterpriseId
      //     AND Id = @AccountId
      //     AND Category IN (8, 9)
      //     AND Inactive = 0
      //     AND Deleted = 0
      // `);

      //     if (freightAccountResult.recordset.length === 0) {
      //       throw new BadRequestException(
      //         'Freight payment account must be an active Cash or Bank account.',
      //       );
      //     }
      //   }

      // 6. Validate products and calculate goods total
      let calculatedGoodsTotal = 0;

      for (const item of itemsResult.recordset) {
        console.log('Purchase Item:', item);
        console.log('ProductId:', item.productId);
        const productResult = await new sql.Request(dbTransaction)
          .input('EnterpriseId', sql.Int, enterpriseId)
          .input('ProductId', sql.Int, item.productId).query(`
      SELECT Id
      FROM Products
      WHERE EnterpriseId = @EnterpriseId
        AND Id = @ProductId
        AND IsServiceProduct = 0
        AND Deleted = 0
    `);

        if (productResult.recordset.length === 0) {
          throw new BadRequestException(
            `Product ${item.productId} is invalid or unavailable.`,
          );
        }

        const qty = Number(item.qty);
        const originalRate = Number(item.ratePerUnitO);
        const lineDiscount = Number(item.Discount) || 0;

        if (
          !Number.isInteger(qty) ||
          qty <= 0 ||
          !Number.isFinite(originalRate) ||
          originalRate < 0 ||
          !Number.isFinite(lineDiscount) ||
          lineDiscount < 0
        ) {
          throw new BadRequestException(
            'Purchase item quantity, rate, or discount is invalid.',
          );
        }

        const lineTotal = qty * originalRate;

        if (lineDiscount > lineTotal) {
          throw new BadRequestException(
            'An item discount cannot exceed its original goods amount.',
          );
        }

        calculatedGoodsTotal += lineTotal - lineDiscount;
      }

      const invoiceDiscount = Number(invoice.TotalDiscount) || 0;

      if (invoiceDiscount < 0 || invoiceDiscount > calculatedGoodsTotal) {
        throw new BadRequestException(
          'Invoice discount cannot exceed the goods total.',
        );
      }

      const goodsTotal = Number(
        (calculatedGoodsTotal - invoiceDiscount).toFixed(2),
      );

      // 7. Validate supplier payments
      const payments = body.payments || [];

      let totalSupplierPayments = 0;

      for (const payment of payments) {
        const amount = Number(payment.amount);

        if (!Number.isFinite(amount) || amount <= 0) {
          throw new BadRequestException(
            'Supplier payment amount must be greater than zero.',
          );
        }

        const paymentAccountResult = await new sql.Request(dbTransaction)
          .input('EnterpriseId', sql.Int, enterpriseId)
          .input('AccountId', sql.Int, payment.accountId).query(`
      SELECT Id
      FROM Accounts
      WHERE EnterpriseId = @EnterpriseId
        AND Id = @AccountId
        AND Category IN (8, 9)
        AND Inactive = 0
        AND Deleted = 0
    `);

        if (paymentAccountResult.recordset.length === 0) {
          throw new BadRequestException(
            `Payment account ${payment.accountId} must be an active Cash or Bank account.`,
          );
        }

        totalSupplierPayments += amount;
      }

      totalSupplierPayments = Number(totalSupplierPayments.toFixed(2));

      if (totalSupplierPayments > goodsTotal) {
        throw new BadRequestException(
          'Supplier payments cannot exceed the goods total.',
        );
      }

      const supplierBalance = Number(
        (goodsTotal - totalSupplierPayments).toFixed(2),
      );

      // 8. Get system accounts
      const systemAccountsResult = await new sql.Request(dbTransaction).input(
        'EnterpriseId',
        sql.Int,
        enterpriseId,
      ).query(`
    SELECT Id, Name
    FROM Accounts
    WHERE EnterpriseId = @EnterpriseId
      AND IsSystemAccount = 1
      AND Deleted = 0
      AND Inactive = 0
      AND Category IN (4, 15)
  `);

      const systemAccounts = systemAccountsResult.recordset;

      const inventoryAccount = systemAccounts.find(
        (account) => account.Name === 'Inventory',
      );

      const freightExpenseAccount = systemAccounts.find(
        (account) => account.Name === 'Freight Expense',
      );

      if (!inventoryAccount) {
        throw new BadRequestException(
          'Inventory system account not found for this enterprise.',
        );
      }

      if (fare > 0 && !freightExpenseAccount) {
        throw new BadRequestException(
          'Freight Expense system account not found for this enterprise.',
        );
      }

      // 9. Goods purchase accounting transaction
      if (goodsTotal <= 0) {
        throw new BadRequestException(
          'Goods total must be greater than zero to confirm a purchase.',
        );
      }

      const purchaseTransactionResult = await new sql.Request(dbTransaction)
        .input('TransactionCategoryId', sql.Int, 2)
        .input('ReferenceTableId', sql.Int, 3)
        .input('ReferenceId', sql.Int, purchaseId)
        .input('Amount', sql.Decimal(18, 2), goodsTotal)
        .input('AddedBy', sql.Int, loginId)
        .input('EnterpriseId', sql.Int, enterpriseId).query(`
    INSERT INTO Transactions (
      transactionCategoryId,
      referenceTableId,
      referenceId,
      amount,
      addedBy,
      enterpriseId
    )
    OUTPUT INSERTED.Id AS transactionId
    VALUES (
      @TransactionCategoryId,
      @ReferenceTableId,
      @ReferenceId,
      @Amount,
      @AddedBy,
      @EnterpriseId
    )
  `);

      const purchaseTransactionId =
        purchaseTransactionResult.recordset[0].transactionId;

      if (!purchaseTransactionId) {
        throw new Error('Failed to retrieve purchase transaction ID.');
      }

      // Debit Inventory
      await new sql.Request(dbTransaction)
        .input('EnterpriseId', sql.Int, enterpriseId)
        .input('TransactionId', sql.Int, purchaseTransactionId)
        .input('AccountId', sql.Int, inventoryAccount.Id)
        .input('Amount', sql.Decimal(18, 2), goodsTotal)
        .input('AddedBy', sql.Int, loginId).query(`
    INSERT INTO TransactionEntries (
      enterpriseId,
      transactionId,
      accountId,
      debitAmount,
      creditAmount,
      note,
      addedBy
    )
    VALUES (
      @EnterpriseId,
      @TransactionId,
      @AccountId,
      @Amount,
      0,
      'Inventory received from purchase',
      @AddedBy
    )
  `);

      // Credit Supplier
      await new sql.Request(dbTransaction)
        .input('EnterpriseId', sql.Int, enterpriseId)
        .input('TransactionId', sql.Int, purchaseTransactionId)
        .input('AccountId', sql.Int, invoice.AccountId)
        .input('Amount', sql.Decimal(18, 2), goodsTotal)
        .input('AddedBy', sql.Int, loginId).query(`
    INSERT INTO TransactionEntries (
      enterpriseId,
      transactionId,
      accountId,
      debitAmount,
      creditAmount,
      note,
      addedBy
    )
    VALUES (
      @EnterpriseId,
      @TransactionId,
      @AccountId,
      0,
      @Amount,
      'Goods purchased from supplier',
      @AddedBy
    )
  `);

      // 10. Record supplier payments
      for (const payment of payments) {
        // Create payment record
        const paymentResult = await new sql.Request(dbTransaction)
          .input('EnterpriseId', sql.Int, enterpriseId)
          .input('InvoiceId', sql.Int, purchaseId)
          .input('PaymentAccountId', sql.Int, payment.accountId)
          .input('PartyAccountId', sql.Int, invoice.AccountId)
          .input('Amount', sql.Decimal(18, 2), payment.amount)
          .input('AddedBy', sql.Int, loginId)
          .input('PaymentPurpose', sql.TinyInt, 1).query(`
      INSERT INTO InvoicePayments (
        EnterpriseId,
        InvoiceId,
        PaymentAccountId,
        PartyAccountId,
        Amount,
        AddedBy,
        PaymentPurpose
      )
      OUTPUT INSERTED.Id
      VALUES (
        @EnterpriseId,
        @InvoiceId,
        @PaymentAccountId,
        @PartyAccountId,
        @Amount,
        @AddedBy,
        @PaymentPurpose
      )
    `);

        const paymentId = paymentResult.recordset[0].Id;

        // Create payment transaction
        const paymentTransactionResult = await new sql.Request(dbTransaction)
          .input('TransactionCategoryId', sql.Int, 2)
          .input('ReferenceTableId', sql.Int, 11)
          .input('ReferenceId', sql.Int, paymentId)
          .input('Amount', sql.Decimal(18, 2), payment.amount)
          .input('AddedBy', sql.Int, loginId)
          .input('EnterpriseId', sql.Int, enterpriseId).query(`
      INSERT INTO Transactions (
        transactionCategoryId,
        referenceTableId,
        referenceId,
        amount,
        addedBy,
        enterpriseId
      )
      OUTPUT INSERTED.Id AS transactionId
      VALUES (
        @TransactionCategoryId,
        @ReferenceTableId,
        @ReferenceId,
        @Amount,
        @AddedBy,
        @EnterpriseId
      )
    `);

    console.log(
  'Supplier Payment Transaction Result:',
  paymentTransactionResult.recordset,
);

        const paymentTransactionId = paymentTransactionResult.recordset[0].transactionId;

        if (!paymentTransactionId) {
          throw new Error(
            'Failed to retrieve supplier payment transaction ID.',
          );
        }

        // Debit Supplier
        await new sql.Request(dbTransaction)
          .input('EnterpriseId', sql.Int, enterpriseId)
          .input('TransactionId', sql.Int, paymentTransactionId)
          .input('AccountId', sql.Int, invoice.AccountId)
          .input('Amount', sql.Decimal(18, 2), payment.amount)
          .input('AddedBy', sql.Int, loginId).query(`
      INSERT INTO TransactionEntries (
        enterpriseId,
        transactionId,
        accountId,
        debitAmount,
        creditAmount,
        note,
        addedBy
      )
      VALUES (
        @EnterpriseId,
        @TransactionId,
        @AccountId,
        @Amount,
        0,
        'Supplier payment for purchase',
        @AddedBy
      )
    `);

        // Credit Cash / Bank
        await new sql.Request(dbTransaction)
          .input('EnterpriseId', sql.Int, enterpriseId)
          .input('TransactionId', sql.Int, paymentTransactionId)
          .input('AccountId', sql.Int, payment.accountId)
          .input('Amount', sql.Decimal(18, 2), payment.amount)
          .input('AddedBy', sql.Int, loginId).query(`
      INSERT INTO TransactionEntries (
        enterpriseId,
        transactionId,
        accountId,
        debitAmount,
        creditAmount,
        note,
        addedBy
      )
      VALUES (
        @EnterpriseId,
        @TransactionId,
        @AccountId,
        0,
        @Amount,
        'Cash or bank payment to supplier',
        @AddedBy
      )
    `);
      }

      // 11. Record freight payment
      if (fare > 0) {
        const freightPaymentAccountId = Number(body.freightPaymentAccountId);

        // Create freight payment record
        const freightPaymentResult = await new sql.Request(dbTransaction)
          .input('EnterpriseId', sql.Int, enterpriseId)
          .input('InvoiceId', sql.Int, purchaseId)
          .input('PaymentAccountId', sql.Int, freightPaymentAccountId)
          .input(
            'PartyAccountId',
            sql.Int,
            invoice.FareAccountId ? Number(invoice.FareAccountId) : null,
          )
          .input('Amount', sql.Decimal(18, 2), fare)
          .input('AddedBy', sql.Int, loginId)
          .input('PaymentPurpose', sql.TinyInt, 2).query(`
      INSERT INTO InvoicePayments (
        EnterpriseId,
        InvoiceId,
        PaymentAccountId,
        PartyAccountId,
        Amount,
        AddedBy,
        PaymentPurpose
      )
      OUTPUT INSERTED.Id
      VALUES (
        @EnterpriseId,
        @InvoiceId,
        @PaymentAccountId,
        @PartyAccountId,
        @Amount,
        @AddedBy,
        @PaymentPurpose
      )
    `);

        const freightPaymentId = freightPaymentResult.recordset[0].Id;

        // Create freight expense transaction
        const freightTransactionResult = await new sql.Request(dbTransaction)
          .input('TransactionCategoryId', sql.Int, 6)
          .input('ReferenceTableId', sql.Int, 11)
          .input('ReferenceId', sql.Int, freightPaymentId)
          .input('Amount', sql.Decimal(18, 2), fare)
          .input('AddedBy', sql.Int, loginId)
          .input('EnterpriseId', sql.Int, enterpriseId).query(`
      INSERT INTO Transactions (
        transactionCategoryId,
        referenceTableId,
        referenceId,
        amount,
        addedBy,
        enterpriseId
      )
      OUTPUT INSERTED.Id AS transactionId
      VALUES (
        @TransactionCategoryId,
        @ReferenceTableId,
        @ReferenceId,
        @Amount,
        @AddedBy,
        @EnterpriseId
      )
    `);

        const freightTransactionId =
          freightTransactionResult.recordset[0].transactionId;
        if (!freightTransactionId) {
          throw new Error(
            'Failed to retrieve supplier payment transaction ID.',
          );
        }

        // Debit Freight Expense
        await new sql.Request(dbTransaction)
          .input('EnterpriseId', sql.Int, enterpriseId)
          .input('TransactionId', sql.Int, freightTransactionId)
          .input('AccountId', sql.Int, freightExpenseAccount.Id)
          .input('Amount', sql.Decimal(18, 2), fare)
          .input('AddedBy', sql.Int, loginId).query(`
      INSERT INTO TransactionEntries (
        enterpriseId,
        transactionId,
        accountId,
        debitAmount,
        creditAmount,
        note,
        addedBy
      )
      VALUES (
        @EnterpriseId,
        @TransactionId,
        @AccountId,
        @Amount,
        0,
        'Freight expense for purchase',
        @AddedBy
      )
    `);

        // Credit Cash / Bank
        await new sql.Request(dbTransaction)
          .input('EnterpriseId', sql.Int, enterpriseId)
          .input('TransactionId', sql.Int, freightTransactionId)
          .input('AccountId', sql.Int, freightPaymentAccountId)
          .input('Amount', sql.Decimal(18, 2), fare)
          .input('AddedBy', sql.Int, loginId).query(`
      INSERT INTO TransactionEntries (
        enterpriseId,
        transactionId,
        accountId,
        debitAmount,
        creditAmount,
        note,
        addedBy
      )
      VALUES (
        @EnterpriseId,
        @TransactionId,
        @AccountId,
        0,
        @Amount,
        'Freight payment',
        @AddedBy
      )
    `);
      }

      // 12. Record stock movements
      for (const item of itemsResult.recordset) {
        const qty = Number(item.qty);
        const originalRate = Number(item.ratePerUnitO);

        // Create stock movement
        await new sql.Request(dbTransaction)
          .input('EnterpriseId', sql.Int, enterpriseId)
          .input('ProductId', sql.Int, item.productId)
          .input('MovementTypeId', sql.Int, 1)
          .input('Qty', sql.Decimal(18, 2), qty)
          .input('RatePerUnit', sql.Decimal(10, 2), originalRate)
          .input('ReferenceTableId', sql.Int, 5)
          .input('ReferenceId', sql.Int, item.id)
          .input('AddedBy', sql.Int, loginId).query(`
      INSERT INTO StockMovements (
        EnterpriseId,
        ProductId,
        MovementTypeId,
        Qty,
        RatePerUnit,
        ReferenceTableId,
        ReferenceId,
        AddedBy
      )
      VALUES (
        @EnterpriseId,
        @ProductId,
        @MovementTypeId,
        @Qty,
        @RatePerUnit,
        @ReferenceTableId,
        @ReferenceId,
        @AddedBy
      )
    `);

        // Update cached current stock
        await new sql.Request(dbTransaction)
          .input('EnterpriseId', sql.Int, enterpriseId)
          .input('ProductId', sql.Int, item.productId)
          .input('Qty', sql.Int, qty).query(`
      UPDATE Products
      SET CurrentStock = ISNULL(CurrentStock, 0) + @Qty
      WHERE EnterpriseId = @EnterpriseId
        AND Id = @ProductId
        AND Deleted = 0
    `);
      }

      // 13. Confirm purchase invoice
      await new sql.Request(dbTransaction)
        .input('EnterpriseId', sql.Int, enterpriseId)
        .input('PurchaseId', sql.Int, purchaseId)
        .input('PaidAmount', sql.Decimal(18, 2), totalSupplierPayments)
        .input('Balance', sql.Decimal(18, 2), supplierBalance)
        .input('UpdatedBy', sql.Int, loginId).query(`
    UPDATE Invoices
    SET
      IsDraft = 0,
      PaidAmount = @PaidAmount,
      Balance = @Balance,
      UpdatedAt = GETDATE(),
      UpdatedBy = @UpdatedBy
    WHERE EnterpriseId = @EnterpriseId
      AND Id = @PurchaseId
      AND IsDraft = 1
      AND Deleted = 0
  `);

      // 14. Commit everything
      await dbTransaction.commit();

      return {
        success: true,
        message: 'Purchase invoice confirmed successfully.',
        data: {
          purchaseId,
          goodsTotal,
          freight: fare,
          supplierPayments: totalSupplierPayments,
          supplierBalance,
        },
      };
    } catch (error) {
      if (dbTransaction) {
        try {
          await dbTransaction.rollback();
        } catch {}
      }

      throw error;
    }
  }

}
