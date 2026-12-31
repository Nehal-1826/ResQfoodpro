-- ResQFood MySQL 8.0 (InnoDB) Reference Schema
-- Matches Section 12 of the ResQFood System Specification

CREATE DATABASE IF NOT EXISTS resqfood CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE resqfood;

CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(36) PRIMARY KEY,
  email VARCHAR(255) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  full_name VARCHAR(255) NOT NULL,
  role ENUM('donor', 'ngo', 'volunteer', 'admin') NOT NULL,
  phone VARCHAR(30),
  status ENUM('active', 'suspended', 'pending') NOT NULL DEFAULT 'active',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS organisations (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  org_type ENUM('donor', 'ngo') NOT NULL,
  name VARCHAR(255) NOT NULL,
  address TEXT NOT NULL,
  city VARCHAR(100) NOT NULL DEFAULT 'Salem',
  lat DECIMAL(10, 7) NOT NULL,
  lng DECIMAL(10, 7) NOT NULL,
  capacity_meals INT NOT NULL DEFAULT 100,
  accepted_categories JSON NOT NULL,
  contact_person VARCHAR(255),
  contact_phone VARCHAR(30),
  fssai_reg VARCHAR(100),
  verified TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS volunteers (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL,
  vehicle_type VARCHAR(100) NOT NULL DEFAULT 'Two-Wheeler',
  capacity_meals INT NOT NULL DEFAULT 80,
  city VARCHAR(100) NOT NULL DEFAULT 'Salem',
  lat DECIMAL(10, 7) NOT NULL,
  lng DECIMAL(10, 7) NOT NULL,
  availability ENUM('available', 'on_task', 'offline') NOT NULL DEFAULT 'available',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS food_listings (
  id VARCHAR(36) PRIMARY KEY,
  donor_org_id VARCHAR(36) NOT NULL,
  created_by VARCHAR(36) NOT NULL,
  food_name VARCHAR(255) NOT NULL,
  category VARCHAR(100) NOT NULL,
  unit VARCHAR(50) NOT NULL DEFAULT 'meals',
  description TEXT,
  allergens TEXT,
  storage_notes TEXT,
  transport_notes TEXT,
  prepared_at DATETIME NOT NULL,
  consume_by DATETIME NOT NULL,
  pickup_start DATETIME NOT NULL,
  pickup_end DATETIME NOT NULL,
  city VARCHAR(100) NOT NULL DEFAULT 'Salem',
  lat DECIMAL(10, 7) NOT NULL,
  lng DECIMAL(10, 7) NOT NULL,
  address TEXT NOT NULL,
  status VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (donor_org_id) REFERENCES organisations(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS food_batches (
  id VARCHAR(36) PRIMARY KEY,
  listing_id VARCHAR(36) NOT NULL,
  batch_code VARCHAR(64) UNIQUE NOT NULL,
  listed_qty INT NOT NULL,
  available_qty INT NOT NULL,
  reserved_qty INT NOT NULL DEFAULT 0,
  in_transit_qty INT NOT NULL DEFAULT 0,
  received_qty INT NOT NULL DEFAULT 0,
  lost_rejected_qty INT NOT NULL DEFAULT 0,
  closed_qty INT NOT NULL DEFAULT 0,
  status ENUM('ACTIVE', 'PARTIALLY_ALLOCATED', 'FULLY_ALLOCATED', 'COMPLETED', 'CLOSED') NOT NULL DEFAULT 'ACTIVE',
  consume_by DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (listing_id) REFERENCES food_listings(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS reservation_ledger (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  batch_id VARCHAR(36) NOT NULL,
  reservation_id VARCHAR(36),
  donor_org_id VARCHAR(36) NOT NULL,
  ngo_org_id VARCHAR(36),
  event_type VARCHAR(64) NOT NULL,
  qty INT NOT NULL,
  available_after INT NOT NULL,
  reserved_after INT NOT NULL,
  in_transit_after INT NOT NULL,
  received_after INT NOT NULL,
  lost_rejected_after INT NOT NULL,
  closed_after INT NOT NULL,
  actor_user_id VARCHAR(36) NOT NULL,
  actor_role VARCHAR(32) NOT NULL,
  reason TEXT NOT NULL,
  delivery_task_id VARCHAR(36),
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (batch_id) REFERENCES food_batches(id)
) ENGINE=InnoDB;
