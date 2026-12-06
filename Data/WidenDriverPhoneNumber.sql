SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF EXISTS (
    SELECT 1
    FROM dbo.Drivers
    WHERE LEN(PhoneNumber) <> 11 OR PhoneNumber LIKE N'%[^0-9]%'
)
    THROW 50001, 'Normalize existing driver phone numbers to exactly 11 digits before applying this change.', 1;

IF EXISTS (
    SELECT 1
    FROM sys.indexes
    WHERE object_id = OBJECT_ID(N'dbo.Drivers')
      AND name = N'IX_Drivers_PhoneNumber'
)
    DROP INDEX IX_Drivers_PhoneNumber ON dbo.Drivers;

ALTER TABLE dbo.Drivers
    ALTER COLUMN PhoneNumber NVARCHAR(11) NOT NULL;

CREATE UNIQUE INDEX IX_Drivers_PhoneNumber
    ON dbo.Drivers (PhoneNumber);

IF NOT EXISTS (
    SELECT 1
    FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID(N'dbo.Drivers')
      AND name = N'CK_Drivers_PhoneNumber_11Digits'
)
    ALTER TABLE dbo.Drivers
        ADD CONSTRAINT CK_Drivers_PhoneNumber_11Digits
        CHECK (LEN(PhoneNumber) = 11 AND PhoneNumber NOT LIKE N'%[^0-9]%');

COMMIT TRANSACTION;
