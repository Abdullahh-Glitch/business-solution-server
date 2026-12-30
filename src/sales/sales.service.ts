import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import * as sql from 'mssql';

import { DatabaseService } from '../database/database.service';

import { CreateSaleDto } from './dto/create-sale.dto';
import { UpdateSaleDto } from './dto/update-sale.dto';
import { GetSalesDto } from './dto/get-sales.dto';
import { ConfirmSaleDto } from './dto/confirm-sale.dto';

@Injectable()
export class SalesService {
  constructor(private readonly databaseService: DatabaseService) {}

  async createSale({
  enterpriseId,
  loginId,
  body,
}: {
  enterpriseId: number;
  loginId: number;
  body: CreateSaleDto;
}) {
  const dto = body;
    const transaction = new sql.Transaction(this.databaseService.connection);

    try {
      await transaction.begin();

      // 1. Validate customer
      const customerResult = await transaction
        .request()
        .input('enterpriseId', sql.Int, enterpriseId)
        .input('customerId', sql.Int, dto.customerId)
        .query(`
          SELECT Id
          FROM Accounts
          WHERE EnterpriseId = @enterpriseId
            AND Id = @customerId
            AND Category = 1
            AND Deleted = 0
            AND Inactive = 0
        `);

      if (customerResult.recordset.length === 0) {
        throw new NotFoundException('Customer not found.');
      }

      // 2. Validate products
      const products = dto.products ?? [];

      if (products.length > 0) {
        const productIds = [...new Set(products.map((item) => item.productId))];

        const productRequest = transaction.request();

        productRequest.input('enterpriseId', sql.Int, enterpriseId);

        const productParams = productIds.map((id, index) => {
          const paramName = `productId${index}`;

          productRequest.input(paramName, sql.Int, id);

          return `@${paramName}`;
        });

        const productResult = await productRequest.query(`
          SELECT id
          FROM Products
          WHERE enterpriseId = @enterpriseId
            AND id IN (${productParams.join(', ')})
            AND isServiceProduct = 0
            AND deleted = 0
        `);

        if (productResult.recordset.length !== productIds.length) {
          throw new BadRequestException(
            'One or more selected products are invalid.',
          );
        }
      }

      // 3. Validate services
      const services = dto.services ?? [];

      if (services.length > 0) {
        const serviceIds = [...new Set(services.map((item) => item.serviceId))];

        const serviceRequest = transaction.request();

        serviceRequest.input('enterpriseId', sql.Int, enterpriseId);

        const serviceParams = serviceIds.map((id, index) => {
          const paramName = `serviceId${index}`;

          serviceRequest.input(paramName, sql.Int, id);

          return `@${paramName}`;
        });

        const serviceResult = await serviceRequest.query(`
            SELECT id
            FROM Services
            WHERE enterpriseId = @enterpriseId
            AND id IN (${serviceParams.join(', ')})
            AND inActive = 0
            AND deleted = 0
        `);

        if (serviceResult.recordset.length !== serviceIds.length) {
          throw new BadRequestException(
            'One or more selected services are invalid or inactive.',
          );
        }

        // 4. Validate assigned employees
        const employeeIds = [
          ...new Set(services.map((item) => item.employeeId)),
        ];

        const employeeRequest = transaction.request();

        employeeRequest.input('enterpriseId', sql.Int, enterpriseId);

        const employeeParams = employeeIds.map((id, index) => {
          const paramName = `employeeId${index}`;

          employeeRequest.input(paramName, sql.Int, id);

          return `@${paramName}`;
        });

        const employeeResult = await employeeRequest.query(`
          SELECT Id
          FROM Accounts
          WHERE EnterpriseId = @enterpriseId
            AND Id IN (${employeeParams.join(', ')})
            AND Category = 3
            AND Deleted = 0
            AND Inactive = 0
        `);

        if (employeeResult.recordset.length !== employeeIds.length) {
          throw new BadRequestException(
            'One or more assigned employees are invalid or inactive.',
          );
        }
      }

      // 5. Ensure invoice has at least one item
      if (products.length === 0 && services.length === 0) {
        throw new BadRequestException(
          'A sales invoice must contain at least one product or service.',
        );
      }

      // 6. Calculate subtotal
      const productTotal = products.reduce(
        (total, item) => total + item.quantity * item.rate,
        0,
      );

      const serviceTotal = services.reduce(
        (total, item) => total + item.quantity * item.rate,
        0,
      );

      const subTotal = Number((productTotal + serviceTotal).toFixed(2));

      // 7. Calculate discount and grand total
      const totalDiscount = Number((dto.discount ?? 0).toFixed(2));

      if (totalDiscount > subTotal) {
        throw new BadRequestException(
          'Discount cannot be greater than the invoice subtotal.',
        );
      }

      const grandTotal = Number((subTotal - totalDiscount).toFixed(2));

      // 8. Insert sales invoice
      const invoiceDate = dto.invoiceDate
        ? new Date(dto.invoiceDate)
        : new Date();

      const invoiceResult = await transaction
        .request()
        .input('enterpriseId', sql.Int, enterpriseId)
        .input('customerId', sql.Int, dto.customerId)
        .input('invoiceDate', sql.DateTime, invoiceDate)
        .input('subTotal', sql.Decimal(18, 2), subTotal)
        .input('totalDiscount', sql.Decimal(18, 2), totalDiscount)
        .input('grandTotal', sql.Decimal(18, 2), grandTotal)
        .input('remarks', sql.NVarChar(sql.MAX), dto.remarks ?? null)
        .input('loginId', sql.Int, loginId).query(`
          INSERT INTO Invoices (
            enterpriseId,
            invoiceCategoryId,
            eDate,
            accountId,
            subTotal,
            fare,
            totalDiscount,
            grandTotal,
            paidAmount,
            balance,
            remarks,
            addedBy,
            isReturn,
            isOrder,
            isDraft,
            deleted
          )
          OUTPUT INSERTED.id
          VALUES (
            @enterpriseId,
            2,
            @invoiceDate,
            @customerId,
            @subTotal,
            0,
            @totalDiscount,
            @grandTotal,
            0,
            @grandTotal,
            @remarks,
            @loginId,
            0,
            0,
            1,
            0
          )
        `);

      const invoiceId = invoiceResult.recordset[0].id;

      // 9. Insert product items
      for (let i = 0; i < products.length; i++) {
        const item = products[i];

        const totalRate = Number((item.quantity * item.rate).toFixed(2));

        await transaction
          .request()
          .input('enterpriseId', sql.Int, enterpriseId)
          .input('invoiceId', sql.Int, invoiceId)
          .input('sr', sql.Int, i + 1)
          .input('productId', sql.Int, item.productId)
          .input('qty', sql.Decimal(18, 2), item.quantity)
          .input('ratePerUnit', sql.Decimal(18, 2), item.rate)
          .input('totalRate', sql.Decimal(18, 2), totalRate).query(`
            INSERT INTO SalesItems (
              enterpriseId,
              invoiceId,
              sr,
              productId,
              qty,
              ratePerUnit,
              totalRate,
              discount,
              deleted
            )
            VALUES (
              @enterpriseId,
              @invoiceId,
              @sr,
              @productId,
              @qty,
              @ratePerUnit,
              @totalRate,
              0,
              0
            )
          `);
      }

      // 10. Insert service items
      for (let i = 0; i < services.length; i++) {
        const item = services[i];

        const totalRate = Number((item.quantity * item.rate).toFixed(2));

        await transaction
          .request()
          .input('enterpriseId', sql.Int, enterpriseId)
          .input('invoiceId', sql.Int, invoiceId)
          .input('sr', sql.Int, products.length + i + 1)
          .input('serviceId', sql.Int, item.serviceId)
          .input('qty', sql.Int, item.quantity)
          .input('price', sql.Decimal(18, 2), item.rate)
          .input('totalRate', sql.Decimal(18, 2), totalRate)
          .input('employeeId', sql.Int, item.employeeId).query(`
            INSERT INTO ServiceSales (
              enterpriseId,
              invoiceId,
              sr,
              serviceId,
              qty,
              price,
              discount,
              totalRate,
              employeeId,
              deleted
            )
            VALUES (
              @enterpriseId,
              @invoiceId,
              @sr,
              @serviceId,
              @qty,
              @price,
              0,
              @totalRate,
              @employeeId,
              0
            )
          `);
      }

      // 11. Commit transaction
      await transaction.commit();

      return {
        message: 'Sales invoice draft created successfully.',
        invoiceId,
        subTotal,
        totalDiscount,
        grandTotal,
        paidAmount: 0,
        balance: grandTotal,
        isDraft: true,
      };
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  async getSales({
  enterpriseId,
  query,
}: {
  enterpriseId: number;
  query: GetSalesDto;
}) {
  const page = query.page ?? 1;
  const limit = query.limit ?? 10;
  const offset = (page - 1) * limit;

  const request = this.databaseService.connection.request();

  request
    .input('enterpriseId', sql.Int, enterpriseId)
    .input('offset', sql.Int, offset)
    .input('limit', sql.Int, limit);

  let whereClause = `
    WHERE i.enterpriseId = @enterpriseId
      AND i.invoiceCategoryId = 2
      AND i.isDraft = 1
      AND i.deleted = 0
  `;

  if (query.customerId) {
    request.input('customerId', sql.Int, query.customerId);
    whereClause += ` AND i.accountId = @customerId`;
  }

  if (query.search?.trim()) {
    request.input('search', sql.NVarChar(100), `%${query.search.trim()}%`);
    whereClause += `
      AND (
        CAST(i.id AS NVARCHAR(30)) LIKE @search
        OR a.Name LIKE @search
      )
    `;
  }

  const result = await request.query(`
    SELECT
      i.id,
      i.eDate AS invoiceDate,
      i.accountId AS customerId,
      a.Name AS customerName,
      i.subTotal,
      i.totalDiscount,
      i.grandTotal,
      i.paidAmount,
      i.balance,
      i.remarks,
      i.isDraft
    FROM Invoices i
    INNER JOIN Accounts a
      ON a.EnterpriseId = i.enterpriseId
      AND a.Id = i.accountId
    ${whereClause}
    ORDER BY i.id DESC
    OFFSET @offset ROWS
    FETCH NEXT @limit ROWS ONLY;

    SELECT COUNT(*) AS total
    FROM Invoices i
    INNER JOIN Accounts a
      ON a.EnterpriseId = i.enterpriseId
      AND a.Id = i.accountId
    ${whereClause};
  `);
  const recordsets = result.recordsets as sql.IRecordSet<any>[];

  return {
  data: recordsets[0],
  pagination: {
    page,
    limit,
    total: recordsets[1][0].total,
    totalPages: Math.ceil(recordsets[1][0].total / limit),
  },
  };
}


async getSale({
  enterpriseId,
  saleId,
}: {
  enterpriseId: number;
  saleId: number;
}) {
  const request = this.databaseService.connection.request();

  request
    .input('enterpriseId', sql.Int, enterpriseId)
    .input('saleId', sql.Int, saleId);

  const invoiceResult = await request.query(`
    SELECT
      i.id,
      i.eDate AS invoiceDate,
      i.accountId AS customerId,
      a.Name AS customerName,
      i.subTotal,
      i.totalDiscount,
      i.grandTotal,
      i.paidAmount,
      i.balance,
      i.remarks,
      i.isDraft
    FROM Invoices i
    INNER JOIN Accounts a
      ON a.EnterpriseId = i.enterpriseId
      AND a.Id = i.accountId
    WHERE i.enterpriseId = @enterpriseId
      AND i.id = @saleId
      AND i.invoiceCategoryId = 2
      AND i.deleted = 0;
  `);

  if (invoiceResult.recordset.length === 0) {
    throw new NotFoundException('Sales invoice not found');
  }

  const invoice = invoiceResult.recordset[0];

  const productsResult = await this.databaseService.connection
    .request()
    .input('enterpriseId', sql.Int, enterpriseId)
    .input('saleId', sql.Int, saleId)
    .query(`
      SELECT
        si.id,
        si.sr,
        si.productId,
        p.name AS productName,
        p.sku,
        si.qty AS quantity,
        si.ratePerUnit AS rate,
        si.discount,
        si.totalRate
      FROM SalesItems si
      INNER JOIN Products p
        ON p.enterpriseId = si.enterpriseId
        AND p.id = si.productId
      WHERE si.enterpriseId = @enterpriseId
        AND si.invoiceId = @saleId
        AND si.deleted = 0
      ORDER BY si.sr;
    `);

  const servicesResult = await this.databaseService.connection
    .request()
    .input('enterpriseId', sql.Int, enterpriseId)
    .input('saleId', sql.Int, saleId)
    .query(`
      SELECT
        ss.id,
        ss.sr,
        ss.serviceId,
        s.name AS serviceName,
        ss.employeeId,
        e.Name AS employeeName,
        ss.qty AS quantity,
        ss.price AS rate,
        ss.discount,
        ss.totalRate
      FROM ServiceSales ss
      INNER JOIN Services s
        ON s.enterpriseId = ss.enterpriseId
        AND s.id = ss.serviceId
      LEFT JOIN Accounts e
        ON e.EnterpriseId = ss.enterpriseId
        AND e.Id = ss.employeeId
      WHERE ss.enterpriseId = @enterpriseId
        AND ss.invoiceId = @saleId
        AND ss.deleted = 0
      ORDER BY ss.sr;
    `);

  const paymentsResult = await this.databaseService.connection
    .request()
    .input('enterpriseId', sql.Int, enterpriseId)
    .input('saleId', sql.Int, saleId)
    .query(`
      SELECT
        id,
        paymentAccountId AS accountId,
        amount,
        paymentDate,
        note
      FROM InvoicePayments
      WHERE enterpriseId = @enterpriseId
        AND invoiceId = @saleId
        AND deleted = 0
        AND paymentPurpose = 1
      ORDER BY id;
    `);

  return {
    ...invoice,
    products: productsResult.recordset,
    services: servicesResult.recordset,
    payments: paymentsResult.recordset,
  };
}

async updateSale({
  enterpriseId,
  updatedBy,
  saleId,
  body,
}: {
  enterpriseId: number;
  updatedBy: number;
  saleId: number;
  body: UpdateSaleDto;
}) {
  const transaction = new sql.Transaction(this.databaseService.connection);

  try {
    await transaction.begin();

    // 1. Find the existing draft invoice and lock it during the update.
    const invoiceResult = await transaction
      .request()
      .input('enterpriseId', sql.Int, enterpriseId)
      .input('saleId', sql.Int, saleId)
      .query(`
        SELECT
          id,
          accountId,
          eDate,
          totalDiscount,
          remarks
        FROM Invoices WITH (UPDLOCK, ROWLOCK)
        WHERE enterpriseId = @enterpriseId
          AND id = @saleId
          AND invoiceCategoryId = 2
          AND isDraft = 1
          AND deleted = 0;
      `);

    if (invoiceResult.recordset.length === 0) {
      throw new NotFoundException(
        'Sales invoice not found or it is no longer a draft.',
      );
    }

    const existingInvoice = invoiceResult.recordset[0];

    // 2. Preserve existing values when fields are omitted.
    const customerId = body.customerId ?? existingInvoice.accountId;

    const existingProductsResult = await transaction
      .request()
      .input('enterpriseId', sql.Int, enterpriseId)
      .input('saleId', sql.Int, saleId)
      .query(`
        SELECT productId, qty, ratePerUnit
        FROM SalesItems
        WHERE enterpriseId = @enterpriseId
          AND invoiceId = @saleId
          AND deleted = 0;
      `);

    const existingServicesResult = await transaction
      .request()
      .input('enterpriseId', sql.Int, enterpriseId)
      .input('saleId', sql.Int, saleId)
      .query(`
        SELECT serviceId, employeeId, qty, price
        FROM ServiceSales
        WHERE enterpriseId = @enterpriseId
          AND invoiceId = @saleId
          AND deleted = 0;
      `);

    const products =
      body.products ??
      existingProductsResult.recordset.map((item) => ({
        productId: item.productId,
        quantity: item.qty,
        rate: item.ratePerUnit,
      }));

    const services =
      body.services ??
      existingServicesResult.recordset.map((item) => ({
        serviceId: item.serviceId,
        employeeId: item.employeeId,
        quantity: item.qty,
        rate: item.price,
      }));

    // 3. Validate customer.
    const customerResult = await transaction
      .request()
      .input('enterpriseId', sql.Int, enterpriseId)
      .input('customerId', sql.Int, customerId)
      .query(`
        SELECT Id
        FROM Accounts
        WHERE EnterpriseId = @enterpriseId
          AND Id = @customerId
          AND Category = 1
          AND Deleted = 0
          AND Inactive = 0;
      `);

    if (customerResult.recordset.length === 0) {
      throw new NotFoundException('Customer not found.');
    }

    // 4. Validate products.
    if (products.length > 0) {
      const productIds = [
        ...new Set(products.map((item) => item.productId)),
      ];

      const productRequest = transaction.request();
      productRequest.input('enterpriseId', sql.Int, enterpriseId);

      const productParams = productIds.map((id, index) => {
        const paramName = `productId${index}`;
        productRequest.input(paramName, sql.Int, id);
        return `@${paramName}`;
      });

      const productResult = await productRequest.query(`
        SELECT id
        FROM Products
        WHERE enterpriseId = @enterpriseId
          AND id IN (${productParams.join(', ')})
          AND isServiceProduct = 0
          AND deleted = 0;
      `);

      if (productResult.recordset.length !== productIds.length) {
        throw new BadRequestException(
          'One or more selected products are invalid.',
        );
      }
    }

    // 5. Validate services and assigned employees.
    if (services.length > 0) {
      const serviceIds = [
        ...new Set(services.map((item) => item.serviceId)),
      ];

      const serviceRequest = transaction.request();
      serviceRequest.input('enterpriseId', sql.Int, enterpriseId);

      const serviceParams = serviceIds.map((id, index) => {
        const paramName = `serviceId${index}`;
        serviceRequest.input(paramName, sql.Int, id);
        return `@${paramName}`;
      });

      const serviceResult = await serviceRequest.query(`
        SELECT id
        FROM Services
        WHERE enterpriseId = @enterpriseId
          AND id IN (${serviceParams.join(', ')})
          AND inActive = 0
          AND deleted = 0;
      `);

      if (serviceResult.recordset.length !== serviceIds.length) {
        throw new BadRequestException(
          'One or more selected services are invalid or inactive.',
        );
      }

      const employeeIds = [
        ...new Set(services.map((item) => item.employeeId)),
      ];

      const employeeRequest = transaction.request();
      employeeRequest.input('enterpriseId', sql.Int, enterpriseId);

      const employeeParams = employeeIds.map((id, index) => {
        const paramName = `employeeId${index}`;
        employeeRequest.input(paramName, sql.Int, id);
        return `@${paramName}`;
      });

      const employeeResult = await employeeRequest.query(`
        SELECT Id
        FROM Accounts
        WHERE EnterpriseId = @enterpriseId
          AND Id IN (${employeeParams.join(', ')})
          AND Category = 3
          AND Deleted = 0
          AND Inactive = 0;
      `);

      if (employeeResult.recordset.length !== employeeIds.length) {
        throw new BadRequestException(
          'One or more assigned employees are invalid or inactive.',
        );
      }
    }

    // 6. Ensure at least one item exists.
    if (products.length === 0 && services.length === 0) {
      throw new BadRequestException(
        'A sales invoice must contain at least one product or service.',
      );
    }

    // 7. Calculate invoice totals.
    const productTotal = products.reduce(
      (total, item) => total + item.quantity * item.rate,
      0,
    );

    const serviceTotal = services.reduce(
      (total, item) => total + item.quantity * item.rate,
      0,
    );

    const subTotal = Number((productTotal + serviceTotal).toFixed(2));

    const totalDiscount = Number(
      (body.discount ?? existingInvoice.totalDiscount ?? 0).toFixed(2),
    );

    if (totalDiscount > subTotal) {
      throw new BadRequestException(
        'Discount cannot be greater than the invoice subtotal.',
      );
    }

    const grandTotal = Number((subTotal - totalDiscount).toFixed(2));

    // 8. Update invoice header.
    const invoiceDate = body.invoiceDate
      ? new Date(body.invoiceDate)
      : existingInvoice.eDate;

    const remarks = body.remarks ?? existingInvoice.remarks ?? null;

    await transaction
      .request()
      .input('enterpriseId', sql.Int, enterpriseId)
      .input('saleId', sql.Int, saleId)
      .input('customerId', sql.Int, customerId)
      .input('invoiceDate', sql.DateTime, invoiceDate)
      .input('subTotal', sql.Decimal(18, 2), subTotal)
      .input('totalDiscount', sql.Decimal(18, 2), totalDiscount)
      .input('grandTotal', sql.Decimal(18, 2), grandTotal)
      .input('remarks', sql.NVarChar(sql.MAX), remarks)
      .input('updatedBy', sql.Int, updatedBy)
      .query(`
        UPDATE Invoices
        SET
          accountId = @customerId,
          eDate = @invoiceDate,
          subTotal = @subTotal,
          totalDiscount = @totalDiscount,
          grandTotal = @grandTotal,
          balance = @grandTotal,
          remarks = @remarks,
          updatedAt = GETDATE(),
          updatedBy = @updatedBy
        WHERE enterpriseId = @enterpriseId
          AND id = @saleId
          AND invoiceCategoryId = 2
          AND isDraft = 1
          AND deleted = 0;
      `);

    // 9. Soft-delete previous invoice lines.
    await transaction
      .request()
      .input('enterpriseId', sql.Int, enterpriseId)
      .input('saleId', sql.Int, saleId)
      .query(`
        UPDATE SalesItems
        SET deleted = 1
        WHERE enterpriseId = @enterpriseId
          AND invoiceId = @saleId;

        UPDATE ServiceSales
        SET deleted = 1
        WHERE enterpriseId = @enterpriseId
          AND invoiceId = @saleId;
      `);

    // 10. Insert updated product lines.
    for (let i = 0; i < products.length; i++) {
      const item = products[i];
      const totalRate = Number(
        (item.quantity * item.rate).toFixed(2),
      );

      await transaction
        .request()
        .input('enterpriseId', sql.Int, enterpriseId)
        .input('invoiceId', sql.Int, saleId)
        .input('sr', sql.Int, i + 1)
        .input('productId', sql.Int, item.productId)
        .input('qty', sql.Decimal(18, 2), item.quantity)
        .input('ratePerUnit', sql.Decimal(18, 2), item.rate)
        .input('totalRate', sql.Decimal(18, 2), totalRate)
        .query(`
          INSERT INTO SalesItems (
            enterpriseId,
            invoiceId,
            sr,
            productId,
            qty,
            ratePerUnit,
            totalRate,
            discount,
            deleted
          )
          VALUES (
            @enterpriseId,
            @invoiceId,
            @sr,
            @productId,
            @qty,
            @ratePerUnit,
            @totalRate,
            0,
            0
          );
        `);
    }

    // 11. Insert updated service lines.
    for (let i = 0; i < services.length; i++) {
      const item = services[i];
      const totalRate = Number(
        (item.quantity * item.rate).toFixed(2),
      );

      await transaction
        .request()
        .input('enterpriseId', sql.Int, enterpriseId)
        .input('invoiceId', sql.Int, saleId)
        .input('sr', sql.Int, products.length + i + 1)
        .input('serviceId', sql.Int, item.serviceId)
        .input('qty', sql.Int, item.quantity)
        .input('price', sql.Decimal(18, 2), item.rate)
        .input('totalRate', sql.Decimal(18, 2), totalRate)
        .input('employeeId', sql.Int, item.employeeId)
        .query(`
          INSERT INTO ServiceSales (
            enterpriseId,
            invoiceId,
            sr,
            serviceId,
            qty,
            price,
            discount,
            totalRate,
            employeeId,
            deleted
          )
          VALUES (
            @enterpriseId,
            @invoiceId,
            @sr,
            @serviceId,
            @qty,
            @price,
            0,
            @totalRate,
            @employeeId,
            0
          );
        `);
    }

    // 12. Commit transaction.
    await transaction.commit();

    return {
      message: 'Sales invoice draft updated successfully.',
      invoiceId: saleId,
      subTotal,
      totalDiscount,
      grandTotal,
      paidAmount: 0,
      balance: grandTotal,
      isDraft: true,
    };
  } catch (error) {
    await transaction.rollback();
    throw error;
  }
}

  async confirmSale({
    enterpriseId,
    loginId,
    saleId,
    body,
  }: {
    enterpriseId: number;
    loginId: number;
    saleId: number;
    body: ConfirmSaleDto;
  }) {
    const pool = this.databaseService.connection;
    const dbTransaction = new sql.Transaction(pool);

    try {
      await dbTransaction.begin();

      // 1. Find and lock the draft invoice.
      const invoiceResult = await dbTransaction
        .request()
        .input('enterpriseId', sql.Int, enterpriseId)
        .input('saleId', sql.Int, saleId)
        .query(`
          SELECT
            id,
            accountId,
            grandTotal,
            totalDiscount
          FROM Invoices WITH (UPDLOCK, HOLDLOCK)
          WHERE enterpriseId = @enterpriseId
            AND id = @saleId
            AND invoiceCategoryId = 2
            AND isReturn = 0
            AND isOrder = 0
            AND isDraft = 1
            AND deleted = 0;
        `);

      if (invoiceResult.recordset.length === 0) {
        throw new NotFoundException(
          'Sales invoice not found or it is no longer a draft.',
        );
      }

      const invoice = invoiceResult.recordset[0];
      const customerId = invoice.accountId;
      const grandTotal = Number(invoice.grandTotal);

      // 2. Validate customer.
      const customerResult = await dbTransaction
        .request()
        .input('enterpriseId', sql.Int, enterpriseId)
        .input('customerId', sql.Int, customerId)
        .query(`
          SELECT Id
          FROM Accounts
          WHERE EnterpriseId = @enterpriseId
            AND Id = @customerId
            AND Category = 1
            AND Inactive = 0
            AND Deleted = 0;
        `);

      if (customerResult.recordset.length === 0) {
        throw new BadRequestException(
          'The customer is invalid or inactive.',
        );
      }

      // 3. Get product and service lines.
      const productsResult = await dbTransaction
        .request()
        .input('enterpriseId', sql.Int, enterpriseId)
        .input('saleId', sql.Int, saleId)
        .query(`
          SELECT
            id,
            productId,
            qty,
            ratePerUnit,
            totalRate
          FROM SalesItems
          WHERE enterpriseId = @enterpriseId
            AND invoiceId = @saleId
            AND deleted = 0
          ORDER BY sr, id;
        `);

      const servicesResult = await dbTransaction
        .request()
        .input('enterpriseId', sql.Int, enterpriseId)
        .input('saleId', sql.Int, saleId)
        .query(`
          SELECT id
          FROM ServiceSales
          WHERE enterpriseId = @enterpriseId
            AND invoiceId = @saleId
            AND deleted = 0;
        `);

      const products = productsResult.recordset;
      const services = servicesResult.recordset;

      if (products.length === 0 && services.length === 0) {
        throw new BadRequestException(
          'The sales invoice must contain at least one item.',
        );
      }

      // 4. Validate payment accounts.
      const payments = body.payments ?? [];

      const paidAmount = Number(
        payments
          .reduce((total, payment) => total + Number(payment.amount), 0)
          .toFixed(2),
      );

      if (paidAmount > grandTotal) {
        throw new BadRequestException(
          'Received payment cannot exceed the invoice total.',
        );
      }

      if (payments.length > 0) {
        const accountIds = [
          ...new Set(payments.map((payment) => payment.accountId)),
        ];

        const accountRequest = dbTransaction.request();

        accountRequest.input('enterpriseId', sql.Int, enterpriseId);

        const accountParams = accountIds.map((id, index) => {
          const paramName = `accountId${index}`;
          accountRequest.input(paramName, sql.Int, id);
          return `@${paramName}`;
        });

        const accountsResult = await accountRequest.query(`
          SELECT Id
          FROM Accounts
          WHERE EnterpriseId = @enterpriseId
            AND Id IN (${accountParams.join(', ')})
            AND Category IN (8, 9)
            AND Inactive = 0
            AND Deleted = 0;
        `);

        if (accountsResult.recordset.length !== accountIds.length) {
          throw new BadRequestException(
            'One or more payment accounts are invalid or inactive.',
          );
        }
      }

      // 5. Get required system accounts.
      const systemAccountsResult = await dbTransaction
        .request()
        .input('enterpriseId', sql.Int, enterpriseId)
        .query(`
          SELECT Id, Name, Category
          FROM Accounts
          WHERE EnterpriseId = @enterpriseId
            AND IsSystemAccount = 1
            AND Inactive = 0
            AND Deleted = 0
            AND Category IN (4, 13, 15)
            AND Name IN (
              'Sales Account',
              'Inventory',
              'COGS'
            );
        `);

      const systemAccounts = systemAccountsResult.recordset;

      const salesAccount = systemAccounts.find(
        (account) => account.Name === 'Sales Account',
      );

      const inventoryAccount = systemAccounts.find(
        (account) => account.Name === 'Inventory',
      );

      const cogsAccount = systemAccounts.find(
        (account) => account.Name === 'COGS',
      );

      if (!salesAccount || !inventoryAccount || !cogsAccount) {
        throw new BadRequestException(
          'Required system accounts (Sales Account, Inventory, COGS) were not found.',
        );
      }

      // 6. Create the main sales transaction.
      if (grandTotal > 0) {
        const salesTransactionResult = await dbTransaction
          .request()
          .input('enterpriseId', sql.Int, enterpriseId)
          .input('amount', sql.Decimal(18, 2), grandTotal)
          .input('loginId', sql.Int, loginId)
          .input('saleId', sql.Int, saleId)
          .query(`
            INSERT INTO Transactions (
              enterpriseId,
              transactionCategoryId,
              referenceTableId,
              referenceId,
              amount,
              addedBy,
              deleted
            )
            OUTPUT INSERTED.id
            VALUES (
              @enterpriseId,
              3,
              3,
              @saleId,
              @amount,
              @loginId,
              0
            );
          `);

        const transactionId = salesTransactionResult.recordset[0].id;

        // Debit customer.
        await dbTransaction
          .request()
          .input('enterpriseId', sql.Int, enterpriseId)
          .input('transactionId', sql.Int, transactionId)
          .input('accountId', sql.Int, customerId)
          .input('amount', sql.Decimal(18, 2), grandTotal)
          .input('loginId', sql.Int, loginId)
          .query(`
            INSERT INTO TransactionEntries (
              enterpriseId,
              transactionId,
              accountId,
              debitAmount,
              creditAmount,
              addedBy,
              deleted
            )
            VALUES (
              @enterpriseId,
              @transactionId,
              @accountId,
              @amount,
              0,
              @loginId,
              0
            );
          `);

        // Credit sales account.
        await dbTransaction
          .request()
          .input('enterpriseId', sql.Int, enterpriseId)
          .input('transactionId', sql.Int, transactionId)
          .input('accountId', sql.Int, salesAccount.Id)
          .input('amount', sql.Decimal(18, 2), grandTotal)
          .input('loginId', sql.Int, loginId)
          .query(`
            INSERT INTO TransactionEntries (
              enterpriseId,
              transactionId,
              accountId,
              debitAmount,
              creditAmount,
              addedBy,
              deleted
            )
            VALUES (
              @enterpriseId,
              @transactionId,
              @accountId,
              0,
              @amount,
              @loginId,
              0
            );
          `);
      }

      // 7. Record received payments.
      for (const payment of payments) {
        const paymentResult = await dbTransaction
          .request()
          .input('enterpriseId', sql.Int, enterpriseId)
          .input('saleId', sql.Int, saleId)
          .input('accountId', sql.Int, payment.accountId)
          .input('amount', sql.Decimal(18, 2), payment.amount)
          .input('customerId', sql.Int, customerId)
          .input('loginId', sql.Int, loginId)
          .query(`
            INSERT INTO InvoicePayments (
              enterpriseId,
              invoiceId,
              paymentAccountId,
              amount,
              partyAccountId,
              paymentPurpose,
              addedBy,
              deleted
            )
            OUTPUT INSERTED.id
            VALUES (
              @enterpriseId,
              @saleId,
              @accountId,
              @amount,
              @customerId,
              1,
              @loginId,
              0
            );
          `);

        const paymentId = paymentResult.recordset[0].id;

        // Create payment transaction.
        const paymentTransactionResult = await dbTransaction
          .request()
          .input('enterpriseId', sql.Int, enterpriseId)
          .input('amount', sql.Decimal(18, 2), payment.amount)
          .input('paymentId', sql.Int, paymentId)
          .input('loginId', sql.Int, loginId)
          .query(`
            INSERT INTO Transactions (
              enterpriseId,
              transactionCategoryId,
              referenceTableId,
              referenceId,
              amount,
              addedBy,
              deleted
            )
            OUTPUT INSERTED.id
            VALUES (
              @enterpriseId,
              3,
              11,
              @paymentId,
              @amount,
              @loginId,
              0
            );
          `);

        const paymentTransactionId =
          paymentTransactionResult.recordset[0].id;

        // Debit Cash/Bank.
        await dbTransaction
          .request()
          .input('enterpriseId', sql.Int, enterpriseId)
          .input('transactionId', sql.Int, paymentTransactionId)
          .input('accountId', sql.Int, payment.accountId)
          .input('amount', sql.Decimal(18, 2), payment.amount)
          .input('loginId', sql.Int, loginId)
          .query(`
            INSERT INTO TransactionEntries (
              enterpriseId,
              transactionId,
              accountId,
              debitAmount,
              creditAmount,
              addedBy,
              deleted
            )
            VALUES (
              @enterpriseId,
              @transactionId,
              @accountId,
              @amount,
              0,
              @loginId,
              0
            );
          `);

        // Credit customer.
        await dbTransaction
          .request()
          .input('enterpriseId', sql.Int, enterpriseId)
          .input('transactionId', sql.Int, paymentTransactionId)
          .input('accountId', sql.Int, customerId)
          .input('amount', sql.Decimal(18, 2), payment.amount)
          .input('loginId', sql.Int, loginId)
          .query(`
            INSERT INTO TransactionEntries (
              enterpriseId,
              transactionId,
              accountId,
              debitAmount,
              creditAmount,
              addedBy,
              deleted
            )
            VALUES (
              @enterpriseId,
              @transactionId,
              @accountId,
              0,
              @amount,
              @loginId,
              0
            );
          `);
      }

      // 8. Process product stock using FIFO.
      let totalCost = 0;

      for (const item of products) {
        const requiredQty = Number(item.qty);

        // Check and lock the product's cached stock.
        const productResult = await dbTransaction
          .request()
          .input('enterpriseId', sql.Int, enterpriseId)
          .input('productId', sql.Int, item.productId)
          .input('requiredQty', sql.Decimal(18, 2), requiredQty)
          .query(`
            SELECT currentStock
            FROM Products WITH (UPDLOCK, HOLDLOCK)
            WHERE enterpriseId = @enterpriseId
              AND id = @productId
              AND isServiceProduct = 0
              AND deleted = 0;
          `);

        if (productResult.recordset.length === 0) {
          throw new BadRequestException(
            `Product ${item.productId} was not found.`,
          );
        }

        const currentStock = Number(
          productResult.recordset[0].currentStock,
        );

        if (currentStock < requiredQty) {
          throw new BadRequestException(
            `Insufficient stock for product ${item.productId}. Available: ${currentStock}, required: ${requiredQty}.`,
          );
        }

        // Find available FIFO batches.
        // Only Purchase (1) and Opening Stock (1002) are incoming batches.
        const batchesResult = await dbTransaction
          .request()
          .input('enterpriseId', sql.Int, enterpriseId)
          .input('productId', sql.Int, item.productId)
          .query(`
            SELECT
              sm.id AS stockMovementId,
              sm.qty,
              sm.ratePerUnit,
              sm.addedAt,
              ISNULL(SUM(ica.qty), 0) AS allocatedQty
            FROM StockMovements sm WITH (UPDLOCK, HOLDLOCK)
            LEFT JOIN InventoryCostAllocations ica
              ON ica.enterpriseId = sm.enterpriseId
              AND ica.stockMovementId = sm.id
              AND ica.deleted = 0
            WHERE sm.enterpriseId = @enterpriseId
              AND sm.productId = @productId
              AND sm.movementTypeId IN (1, 1002)
              AND sm.qty > 0
              AND sm.deleted = 0
            GROUP BY
              sm.id,
              sm.qty,
              sm.ratePerUnit,
              sm.addedAt
            HAVING sm.qty > ISNULL(SUM(ica.qty), 0)
            ORDER BY sm.addedAt ASC, sm.id ASC;
          `);

        let remainingQty = requiredQty;
        let itemCost = 0;

        // Consume the oldest available batch first.
        for (const batch of batchesResult.recordset) {
          if (remainingQty <= 0) break;

          const batchAvailable =
            Number(batch.qty) - Number(batch.allocatedQty);

          if (batchAvailable <= 0) continue;

          const allocatedQty = Math.min(
            remainingQty,
            batchAvailable,
          );

          const ratePerUnit = Number(batch.ratePerUnit);

          const allocationCost = Number(
            (allocatedQty * ratePerUnit).toFixed(2),
          );

          // Save FIFO allocation.
          await dbTransaction
            .request()
            .input('enterpriseId', sql.Int, enterpriseId)
            .input('salesItemId', sql.Int, item.id)
            .input('stockMovementId', sql.Int, batch.stockMovementId)
            .input('qty', sql.Decimal(18, 2), allocatedQty)
            .input('ratePerUnit', sql.Decimal(10, 2), ratePerUnit)
            .input('totalCost', sql.Decimal(18, 2), allocationCost)
            .input('loginId', sql.Int, loginId)
            .query(`
              INSERT INTO InventoryCostAllocations (
                EnterpriseId,
                SalesItemId,
                StockMovementId,
                Qty,
                RatePerUnit,
                TotalCost,
                AddedBy,
                Deleted
              )
              VALUES (
                @enterpriseId,
                @salesItemId,
                @stockMovementId,
                @qty,
                @ratePerUnit,
                @totalCost,
                @loginId,
                0
              );
            `);

          itemCost += allocationCost;
          remainingQty -= allocatedQty;
        }

        if (remainingQty > 0) {
          throw new BadRequestException(
            `Insufficient FIFO stock for product ${item.productId}. Missing quantity: ${remainingQty}.`,
          );
        }

        totalCost += itemCost;

        // Insert negative Sales stock movement.
        await dbTransaction
          .request()
          .input('enterpriseId', sql.Int, enterpriseId)
          .input('productId', sql.Int, item.productId)
          .input('qty', sql.Decimal(18, 2), -requiredQty)
          .input('ratePerUnit', sql.Decimal(10, 2), 0)
          .input('salesItemId', sql.Int, item.id)
          .input('loginId', sql.Int, loginId)
          .query(`
            INSERT INTO StockMovements (
              enterpriseId,
              productId,
              movementTypeId,
              qty,
              ratePerUnit,
              referenceTableId,
              referenceId,
              addedBy,
              deleted
            )
            VALUES (
              @enterpriseId,
              @productId,
              2,
              @qty,
              @ratePerUnit,
              6,
              @salesItemId,
              @loginId,
              0
            );
          `);

        // Update cached stock.
        await dbTransaction
          .request()
          .input('enterpriseId', sql.Int, enterpriseId)
          .input('productId', sql.Int, item.productId)
          .input('qty', sql.Decimal(18, 2), requiredQty)
          .query(`
            UPDATE Products
            SET currentStock = currentStock - @qty
            WHERE enterpriseId = @enterpriseId
              AND id = @productId
              AND currentStock >= @qty;

            IF @@ROWCOUNT = 0
              THROW 50001, 'Product stock update failed.', 1;
          `);
      }

      // 9. Create COGS accounting transaction.
      totalCost = Number(totalCost.toFixed(2));

      if (totalCost > 0) {
        const cogsTransactionResult = await dbTransaction
          .request()
          .input('enterpriseId', sql.Int, enterpriseId)
          .input('amount', sql.Decimal(18, 2), totalCost)
          .input('saleId', sql.Int, saleId)
          .input('loginId', sql.Int, loginId)
          .query(`
            INSERT INTO Transactions (
              enterpriseId,
              transactionCategoryId,
              referenceTableId,
              referenceId,
              amount,
              addedBy,
              deleted
            )
            OUTPUT INSERTED.id
            VALUES (
              @enterpriseId,
              3,
              3,
              @saleId,
              @amount,
              @loginId,
              0
            );
          `);

        const cogsTransactionId =
          cogsTransactionResult.recordset[0].id;

        // Debit COGS.
        await dbTransaction
          .request()
          .input('enterpriseId', sql.Int, enterpriseId)
          .input('transactionId', sql.Int, cogsTransactionId)
          .input('accountId', sql.Int, cogsAccount.Id)
          .input('amount', sql.Decimal(18, 2), totalCost)
          .input('loginId', sql.Int, loginId)
          .query(`
            INSERT INTO TransactionEntries (
              enterpriseId,
              transactionId,
              accountId,
              debitAmount,
              creditAmount,
              addedBy,
              deleted
            )
            VALUES (
              @enterpriseId,
              @transactionId,
              @accountId,
              @amount,
              0,
              @loginId,
              0
            );
          `);

        // Credit Inventory.
        await dbTransaction
          .request()
          .input('enterpriseId', sql.Int, enterpriseId)
          .input('transactionId', sql.Int, cogsTransactionId)
          .input('accountId', sql.Int, inventoryAccount.Id)
          .input('amount', sql.Decimal(18, 2), totalCost)
          .input('loginId', sql.Int, loginId)
          .query(`
            INSERT INTO TransactionEntries (
              enterpriseId,
              transactionId,
              accountId,
              debitAmount,
              creditAmount,
              addedBy,
              deleted
            )
            VALUES (
              @enterpriseId,
              @transactionId,
              @accountId,
              0,
              @amount,
              @loginId,
              0
            );
          `);
      }

      // 10. Update invoice status and payment totals.
      const balance = Number((grandTotal - paidAmount).toFixed(2));

      await dbTransaction
        .request()
        .input('enterpriseId', sql.Int, enterpriseId)
        .input('saleId', sql.Int, saleId)
        .input('paidAmount', sql.Decimal(18, 2), paidAmount)
        .input('balance', sql.Decimal(18, 2), balance)
        .input('loginId', sql.Int, loginId)
        .query(`
          UPDATE Invoices
          SET
            isDraft = 0,
            paidAmount = @paidAmount,
            balance = @balance,
            updatedAt = GETDATE(),
            updatedBy = @loginId
          WHERE enterpriseId = @enterpriseId
            AND id = @saleId
            AND invoiceCategoryId = 2
            AND isDraft = 1
            AND deleted = 0;
        `);

      // 11. Commit everything together.
      await dbTransaction.commit();

      return {
        message: 'Sales invoice confirmed successfully.',
        invoiceId: saleId,
        grandTotal,
        paidAmount,
        balance,
        totalCost,
        isDraft: false,
      };
    } catch (error) {
      try {
        await dbTransaction.rollback();
      } catch {
        // Transaction may already have been rolled back.
      }

      throw error;
    }
  }

}
