Car Service Management System (CSMS)

CSMS is a system for managing car service center operations in one place. It provides portals for customers, employees, administrators, and drivers, with features for service bookings, visit tracking, vehicles, inventory, rentals, and emergency requests. The project includes a web frontend, a mobile app in development, a backend API, and a SQL Server database.

## Project Contents

| Folder | Contents |
| --- | --- |
| CSMS-main/ | ASP.NET Core API |
| CSMS-Front/ | Web application built with React and Vite |
| Database/CSMS.bak | SQL Server database backup |

## Main Features

- Account registration, sign-in, and role management for customers, employees, drivers, and administrators.
- Customer profiles, vehicles, and branch management.
- Service visit booking and status tracking.
- Branch product and inventory management.
- Car rental reservations and tracking.
- Emergency and towing requests with live updates and notifications.
- Admin dashboards and reports.
- Arabic and English web interface, including right-to-left layout support for Arabic.

## Technologies

### Backend

- C# and ASP.NET Core Web API (.NET 10)
- Entity Framework Core and SQL Server
- ASP.NET Core Identity for users and roles
- JWT authentication
- SignalR for notifications and real-time updates
- OpenAPI/Swagger UI for exploring the API
- MailKit for email

### Web Frontend

- React 19 and TypeScript
- Vite 7
- React Router
- Tailwind CSS 4
- SignalR Client
- Leaflet and MapLibre for maps
- Recharts for charts



### Database

- Microsoft SQL Server
- Backup file: Database/CSMS.bak

## Requirements

- Windows is recommended for the setup steps below.
- .NET SDK 10.
- Node.js compatible with Vite 7 and npm.
- Microsoft SQL Server (such as SQL Server Express) and SQL Server Management Studio to restore the backup.

## Setup and Run

Start the database first, then the backend, followed by the frontend you want to use. Keep a separate Terminal window open for each application while developing.

### 1. Database

1. Start SQL Server and note the instance name, for example localhost\SQLEXPRESS.
2. Open SQL Server Management Studio and connect to the instance.
3. In Databases, select Restore Database..., choose Device, and select Database/CSMS.bak. Set the destination database name to CSMS, then restore it.
4. Make sure the Windows account used by the backend has access to the database. If you use a different instance or authentication method, update the connection string accordingly.

> The delivered CSMS-Backend folder currently has no Migrations folder. Running the application therefore depends on restoring this backup or preparing the database schema using the method adopted by the project team.

### 2. Configure and Run the Backend

From the project root:

    cd CSMS-Backend
    dotnet restore
    dotnet run

Development settings are in appsettings.json and the project launch settings. The default connection targets a SQL Server Express instance and a database named CSMS. The local launch profiles use:

- API: https://localhost:7260 or http://localhost:5272
- OpenAPI/Swagger UI in Development mode: https://localhost:7260/swagger/index.html

If your database settings differ, configure them locally with User Secrets instead of committing passwords or JWT keys to Git:

    dotnet user-secrets init
    dotnet user-secrets set "ConnectionStrings:conString" "Server=localhost\SQLEXPRESS;Database=CSMS;Trusted_Connection=True;TrustServerCertificate=True"
    dotnet user-secrets set "Jwt:SecretKey" "<replace-with-a-strong-local-secret>"

Configure any required EmailSettings values as User Secrets or in local settings that are not committed to the repository. Do not share JWT secrets, email credentials, or passwords.

### 3. Configure and Run the Web Frontend

From the project root:

    cd CSMS-Front
    npm install
    npm run dev

Vite normally serves the frontend at http://localhost:5180. The vite.config.ts file configures a proxy to the backend at https://localhost:7260, so start the backend first. To connect API/SignalR directly to a different address, create a .env file in CSMS-Front with:

    VITE_API_URL=https://localhost:7260

Other commands:

    npm run build
    npm run preview


## Build and Checks

Build the production web frontend:

    cd CSMS-Front
    npm run build

Build the backend:

    cd CSMS-Backend
    dotnet build

## Notes

- On startup, the backend creates the driver, customer, admin, and employee roles.
- Frontend API addresses must match the backend address. Update CORS if you use a different host or port.
- CSMS-Front/specification.md is a reference for the intended API design. When it differs from the implementation, the current source code defines the behavior of the running version.
- Restoring CSMS.bak or using a prepared database is required before running features that depend on database data.
- Before publishing the project, replace secrets and credentials in development configuration files with secure values, and keep them out of Git.

## License

Check the license files included in the subfolders before reusing any part of the project.
